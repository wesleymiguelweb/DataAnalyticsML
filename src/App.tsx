import { useEffect, useMemo, useState, type FormEvent } from 'react'
import ReactECharts from 'echarts-for-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  BarChart3,
  Boxes,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Database,
  Download,
  Eye,
  EyeOff,
  HelpCircle,
  LogOut,
  Info,
  LayoutDashboard,
  Megaphone,
  PanelLeft,
  Printer,
  Search,
  Sparkles,
  TrendingUp,
  Upload,
  Wrench,
  Zap,
} from 'lucide-react'
import { SkuPortfolioView } from './features/skus/SkuPortfolioView'
import { OrderDreView } from './features/dre/OrderDreView'
import { CockpitView } from './features/cockpit/CockpitView'
import { ToolsView } from './features/tools/ToolsView'
import { PeriodDreView } from './features/tools/PeriodDreView'
import { SkillsView } from './features/skills/SkillsView'
import { IndicatorsView } from './features/indicators/IndicatorsView'
import { SimpleFinancialOverview } from './features/home/SimpleFinancialOverview'
import { DecisionPanel } from './features/home/DecisionPanel'
import { WeeklyJournal } from './features/home/WeeklyJournal'
import { CashFlowView } from './features/cashflow/CashFlowView'
import { BudgetManagementView } from './features/BudgetManagementView'
import { AnalysisWorkbench } from './features/analysis/AnalysisWorkbench'
import { CompanyProfileView } from './features/company/CompanyProfileView'
import { PlanningView } from './features/planning/PlanningView'
import { AdvertisingView } from './features/ads/AdvertisingView'
import { CalculatorView } from './features/calculator/CalculatorView'
import { FrostedEmpty } from './design-system/primitives'
import { DataContextBar, type CompanyContext } from './design-system/DataContextBar'
import { PeriodPicker } from './features/period/PeriodPicker'
import { usePeriod } from './features/period/usePeriod'
import { QueryView } from './features/query/QueryView'
import { MlReportImport } from './features/import/MlReportImport'
import { InboxPanel } from './features/import/InboxPanel'
import { SettingsView, type SettingsSection } from './features/settings/SettingsView'
import { ManagementView } from './features/management/ManagementView'
import { AdsBudgetView } from './features/management/AdsBudgetView'
import { CpcControlView } from './features/management/CpcControlView'
import { CampaignsView } from './features/management/CampaignsView'
import { BrandBudgetView } from './features/management/BrandBudgetView'
import { DataGapsBanner } from './features/management/DataGapsBanner'
import { conversionFunnelSchema, financialOverviewSchema, adminOverviewSchema } from '../frontend/contracts/analytics.schema'
import type { AdminDecision, AdminDecisionStatus, AdminOverviewPayload, ConversionFunnelPayload, FinancialOverviewPayload } from '../frontend/contracts/analytics'
import { isMaskSensitiveCosts, setMaskSensitiveCosts, notifyIfUnauthorized } from './lib/api'
import { withPeriod } from './lib/period'
import { subscribeEvents } from './lib/events'
import { useSession } from './features/auth/session'
import { StoryView } from './features/story/StoryView'
import './features/auth/AuthGate.css'
import {
  compareDecimals,
  decimalSign,
  escapeHtml,
  formatInteger,
  formatMoney,
  formatMultiple,
  formatPercent,
  type DecimalString,
} from './lib/format'
import './App.css'

type Analysis = {
  id: string
  title: string
  campaign_name: string | null
  ad_title: string | null
  sku: string | null
  listing_type: string
  sale_price: DecimalString
  cogs: DecimalString
  packaging_cost: DecimalString
  platform_fee_percent: DecimalString
  tax_rate_percent: DecimalString
  organic_revenue: DecimalString
  organic_units: number
  organic_clicks: number
  current_spend: DecimalString
  current_revenue: DecimalString
  ads_units: number
  ads_clicks: number
  current_acos_percent: DecimalString
  break_even_acos_percent: DecimalString
  current_roas_multiple: DecimalString
  tacos_percent: DecimalString
  contribution_after_ads: DecimalString
  total_gross_revenue: DecimalString
  contribution_margin_percent: DecimalString
  ads_revenue_share_percent: DecimalString
  lost_impression_share_budget: DecimalString
  lost_impression_share_rank: DecimalString
  health_cluster: 'champion' | 'drain' | 'opportunity_budget' | 'opportunity_rank'
  recommended_action: string
  analyst_notes: string
  currency_code?: string | null
  period_start?: string | null
  period_end?: string | null
  data_origin?: string | null
  updated_at?: string | null
}

type Summary = {
  total_analyses: number
  total_net_revenue: DecimalString
  total_organic_revenue: DecimalString
  total_ads_revenue: DecimalString
  total_spend: DecimalString
  total_contribution_after_ads: DecimalString
  average_acos: DecimalString
  average_tacos: DecimalString
  average_roas: DecimalString
  average_margin: DecimalString
  global_acos_percent?: string | null
  global_tacos_percent?: string | null
  break_even_acos_percent?: string | null
  counts_by_cluster: {
    champions: number
    drains: number
    opportunity_budget: number
    opportunity_rank: number
  }
}

type MarketplaceFunnel = ConversionFunnelPayload

type Promotion = {
  sku_or_title: string
  proposed_promo_price: DecimalString
  effective_seller_price: DecimalString
  original_margin_percent: DecimalString
  promo_margin_percent: DecimalString
  min_allowed_promo_price: DecimalString
  breakeven_volume_increase_percent: DecimalString | null
  has_fixed_fee_trap: boolean
  verdict: string
  verdict_badge: string
  rationale: string
}

type ImportProfile = {
  file_name: string
  file_hash: string
  row_count: number
  headers: string[]
  columns: Array<{
    name: string
    inferred_type: string
    confidence: number
    missing_count: number
    distinct_count: number
    examples: string[]
    suggested_field: string | null
    is_identifier: boolean
    sensitive: boolean
  }>
  preview: Array<Record<string, unknown>>
  worksheets: string[]
  tables_by_sheet: Record<string, string[]>
  selected_sheet: string | null
  selected_table: string | null
  header_row_number: number
  period: {
    from: string | null
    to: string | null
    source: string | null
  }
  warnings: string[]
  supported_dataset: string
}

type JoinSource = {
  file: File | null
  profile: ImportProfile | null
  sheetName: string
  tableName: string
  key: string
  numberFormat: 'pt-BR' | 'en-US'
  headerConfirmed: boolean
}

type CombinePreview = {
  status: 'prepared_preview'
  publishable: false
  persistence_status: 'preview_only'
  query_engine: 'DuckDB'
  dataframe: {
    row_count: number
    preview_limit: number
    columns: Array<{
      name: string
      source: string
      original_name?: string
      data_type: string
      redacted: boolean
    }>
    preview_rows: Array<Record<string, unknown>>
  }
  relationship: {
    left_key: string
    right_key: string
    cardinality: 'one_to_one' | 'many_to_one' | 'one_to_many'
    grain: string
    duplicate_key_counts: Record<string, { keys: number; extra_rows: number }>
    distinct_non_null_keys: Record<string, number>
    repeated_side: string | null
  }
  reconciliation: {
    left_rows: number
    right_rows: number
    matched_rows: number
    unmatched_left_rows: number
    unmatched_right_rows: number
    null_left_keys: number
    null_right_keys: number
    output_rows: number
    passed: boolean
  }
  lineage: {
    source_system: string
    join_method: string
    sources: Array<{
      side: string
      file_name: string
      file_hash: string
      sheet_or_table: string | null
      row_count: number
      key_column: string
      number_format: string
    }>
  }
  warnings: string[]
}

type SkuCostPreview = {
  status: 'validated' | 'invalid'
  publishable: false
  persistence_status: 'preview_only'
  coverage_status?: string
  cost_coverage_status?: string
  currency_code?: string
  period?: { from: string | null; to: string | null }
  metrics?: {
    line_count: number
    order_count: number
    sku_count: number
    quantity: string | null
    gross_line_amount: string | null
    costed_line_count: number
    unmatched_sku_rows: number
    missing_effective_cost_rows: number
    cogs_amount_on_costed_lines: string | null
    line_amount_after_cogs_on_costed_lines: string | null
  }
  top_skus?: Array<{
    sku: string | null
    line_count: number
    order_count: number
    quantity: string | null
    gross_line_amount: string | null
    costed_line_count: number
    cogs_amount: string | null
    line_amount_after_cogs: string | null
  }>
  status_breakdown?: Array<{
    order_status: string
    line_count: number
    order_count: number
    gross_line_amount: string | null
  }>
  decision_highlights?: Array<{
    severity: string
    title: string
    observation: string
    decision_support: string
  }>
  errors?: Array<{ row_number: number; field?: string; message: string }>
  errors_truncated?: boolean
  lineage?: Record<string, unknown> & {
    sales_file_name?: string
    sales_file_hash?: string
    costs_file_name?: string
    costs_file_hash?: string
  }
  warnings: string[]
}

type ImportedSummary = {
  status: string
  records: number
  data_origin?: string
  period?: { from: string | null; to: string | null }
  metrics: Record<string, string | number | Array<{ status: string; rows: number }> | null>
  unavailable_components?: string[]
  note?: string
}

type DeviationReport = {
  status: string
  dimension: string
  coverage: { records: number; groups: number; with_net_revenue: number }
  metrics: Record<string, { value: string | null; unit: string; status: string; formula: string }>
  freight_histogram: Array<{ bucket: string; groups: number }>
  freight_pareto: Array<{ entity_id: string; shipping_amount: string | null; shipping_share_percent: string | null; cumulative_shipping_percent: string | null }>
  false_champions: Array<{ entity_id: string; revenue_share_percent: string | null; profit_share_percent: string | null }>
  deviations: Array<{ code: string; severity: string; title: string; observation: string; decision_support: string }>
  interpretation: string
  warnings: string[]
}

type MappingField = {
  key: string
  label: string
  required?: boolean
}

type ImportResult = {
  status: 'validated' | 'invalid'
  publishable: boolean
  persistence_status?: string
  row_count: number
  daily_rows?: number
  control_rows?: number
  invalid_rows: number
  reconciliation_passed?: boolean
  reconciliation_status?: string
  reconciliation?: Record<string, unknown>
  errors?: Array<{ row_number: number; field?: string; code?: string; message: string }>
  errors_truncated?: boolean
  file_hash: string
  grain?: string
  coverage?: string
  currency_code?: string
  period?: { from: string | null; to: string | null }
  metrics?: {
    clicks?: number
    impressions?: number
    spend?: string
    attributed_revenue?: string
    attributed_orders?: number | null
    acos_percent?: string | null
    roas?: string | null
    line_count?: number
    order_count?: number
    quantity?: string
    line_revenue?: string
    average_line_revenue_per_order?: string | null
    average_item_price?: string | null
    missing_sku_rows?: number
  }
  top_skus?: Array<{
    sku: string | null
    line_count: number
    order_count: number
    quantity: string
    line_revenue: string
  }>
  daily?: Array<{
    date: string
    order_count: number
    quantity: string
    line_revenue: string
  }>
  status_breakdown?: Array<{
    order_status: string
    order_count: number
    line_revenue: string
  }>
  lineage?: {
    file_name: string
    file_hash: string
    sheet_or_table: string | null
    mapping: Record<string, string>
    mapped_columns: number
    fact_daily_rows: number
    fact_period_rows: number
  }
  decision_highlights?: DecisionHighlight[]
  warnings: string[]
}

type DecisionHighlight = {
  severity: 'info' | 'attention' | 'limitation'
  title: string
  observation: string
  decision_support: string
}

type KnowledgeAnswer = {
  status: 'grounded' | 'insufficient_context'
  answer: string
  retrieval_method: string
  sources: Array<{
    source_id: string
    title: string
    source_path: string
    relevance_score: number
    excerpt: string
  }>
}

const suggestedFieldMapping = (profile: ImportProfile, fields: MappingField[]) => {
  const allowed = new Set(fields.map((field) => field.key))
  const mapping: Record<string, string> = {}
  profile.columns.forEach((column) => {
    if (column.suggested_field && allowed.has(column.suggested_field) && !mapping[column.suggested_field]) {
      mapping[column.suggested_field] = column.name
    }
  })
  return mapping
}

function ColumnMappingEditor({
  profile,
  fields,
  mapping,
  onChange,
}: {
  profile: ImportProfile
  fields: MappingField[]
  mapping: Record<string, string>
  onChange: (mapping: Record<string, string>) => void
}) {
  return (
    <div className="column-map">
      {fields.map((field) => (
        <label key={field.key}>
          <span>{field.label}{field.required && <b> obrigatório</b>}</span>
          <select
            value={mapping[field.key] ?? ''}
            onChange={(event) => onChange({ ...mapping, [field.key]: event.target.value })}
          >
            <option value="">Não mapear</option>
            {profile.headers.map((header) => (
              <option
                key={header}
                value={header}
                disabled={Object.entries(mapping).some(([key, value]) => key !== field.key && value === header)}
              >
                {header}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  )
}

const api = async <T,>(path: string, options?: RequestInit): Promise<T> => {
  // Mesmo recorte de período do cliente central (lib/api.ts).
  const response = await fetch(withPeriod(path), {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(isMaskSensitiveCosts() ? { 'X-Mask-Sensitive': 'true' } : {}),
      ...options?.headers,
    },
  })
  notifyIfUnauthorized(response)
  if (!response.ok) throw new Error(`Erro ${response.status} ao consultar ${path}`)
  return response.json() as Promise<T>
}

const readUploadResponse = async <T,>(response: Response): Promise<T> => {
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    const detail = typeof body.detail === 'string' ? body.detail : `Falha no processamento (${response.status}).`
    throw new Error(detail)
  }
  return body as T
}

const money = (value: number | string) => formatMoney(String(value), 'BRL')

const percentPoints = (value: number | string) => formatPercent(String(value))

const displayCount = (value: unknown) => {
  if (typeof value !== 'number' && typeof value !== 'string') return '—'
  const parsed = Number(value)
  return Number.isFinite(parsed) ? formatInteger(parsed) : 'Indisponível'
}

const multiple = (value: number | string) => formatMultiple(String(value))

const chartLabel = (item: Analysis) => {
  const title = item.ad_title ?? item.title
  return title.length > 20 ? `${title.slice(0, 19)}…` : title
}

const compactMoney = (value: number | string) =>
  typeof value === 'string'
    ? value
    : value >= 1000
      ? `R$ ${(value / 1000).toFixed(value >= 100000 ? 0 : 1).replace('.', ',')}k`
      : money(value)

const exactDecimal = (value: string, precision: number) => {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value)
  if (!match) return '—'
  const [, sign, whole, fraction = ''] = match
  const scale = 10n ** BigInt(precision)
  let scaled = BigInt(whole) * scale + BigInt((fraction + '0'.repeat(precision)).slice(0, precision) || '0')
  if ((fraction[precision] ?? '0') >= '5') scaled += 1n
  const groupedWhole = new Intl.NumberFormat('pt-BR').format(scaled / scale)
  const decimalPart = precision ? `,${String(scaled % scale).padStart(precision, '0')}` : ''
  return `${sign ? '-' : ''}${groupedWhole}${decimalPart}`
}
const exactMoney = (value: string) => {
  const formatted = exactDecimal(value, 2)
  if (formatted === '—') return formatted
  return formatted.startsWith('-') ? `-R$ ${formatted.slice(1)}` : `R$ ${formatted}`
}

const analysisExportColumns: Array<[keyof Analysis, string]> = [
  ['id', 'ID da análise'],
  ['title', 'Produto'],
  ['campaign_name', 'Campanha'],
  ['ad_title', 'Anúncio'],
  ['sku', 'SKU'],
  ['listing_type', 'Modalidade'],
  ['sale_price', 'Preço de venda'],
  ['cogs', 'COGS unitário'],
  ['packaging_cost', 'Embalagem'],
  ['platform_fee_percent', 'Tarifa (%)'],
  ['tax_rate_percent', 'Imposto (%)'],
  ['organic_revenue', 'Receita orgânica'],
  ['organic_units', 'Unidades orgânicas'],
  ['organic_clicks', 'Cliques orgânicos'],
  ['current_spend', 'Gasto Ads'],
  ['current_revenue', 'Receita atribuída Ads'],
  ['ads_units', 'Unidades Ads'],
  ['ads_clicks', 'Cliques Ads'],
  ['current_acos_percent', 'ACOS (%)'],
  ['break_even_acos_percent', 'ACOS de equilíbrio (%)'],
  ['current_roas_multiple', 'ROAS (x)'],
  ['tacos_percent', 'TACOS (%)'],
  ['contribution_after_ads', 'Contribuição pós-Ads'],
  ['contribution_margin_percent', 'Margem de contribuição (%)'],
  ['ads_revenue_share_percent', 'Participação Ads na receita (%)'],
  ['lost_impression_share_budget', 'Impressões perdidas por orçamento (%)'],
  ['lost_impression_share_rank', 'Impressões perdidas por rank (%)'],
  ['health_cluster', 'Classificação'],
  ['recommended_action', 'Próximo passo sugerido'],
  ['analyst_notes', 'Notas do analista'],
]

const recommendedActionLabels: Record<string, string> = {
  scale_budget: 'Avaliar aumento de verba',
  reduce_bid: 'Revisar lance de CPC',
  pause_ad: 'Avaliar pausa do anúncio',
  adjust_price: 'Revisar preço ou promoção',
  maintain: 'Manter e monitorar',
}

const recommendedActionLabel = (action: string) => recommendedActionLabels[action] ?? action

const csvCell = (value: unknown) => {
  const text = typeof value === 'number'
    ? value.toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 20 })
    : value == null
      ? ''
      : String(value)
  const safeText = typeof value === 'string' && /^[\s\u0000-\u001f]*[=+\-@]/.test(text)
    ? `'${text}`
    : text
  return `"${safeText.replace(/"/g, '""')}"`
}

const saveDownload = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const exportAnalysesCsv = (analyses: Analysis[], filePrefix: string) => {
  const lines = [
    analysisExportColumns.map(([, label]) => csvCell(label)).join(';'),
    ...analyses.map((analysis) =>
      analysisExportColumns.map(([key]) => csvCell(
        key === 'recommended_action'
          ? recommendedActionLabel(analysis.recommended_action)
          : analysis[key],
      )).join(';'),
    ),
  ]
  const contents = `\ufeff${lines.join('\r\n')}\r\n`
  saveDownload(
    new Blob([contents], { type: 'text/csv;charset=utf-8' }),
    `${filePrefix}-${new Date().toISOString().slice(0, 10)}.csv`,
  )
}

type NavArea = {
  id: string
  label: string
  icon: typeof LayoutDashboard
  tabs: Array<{ view: string; label: string }>
}

/**
 * Seis áreas de gestão. Cada tela antiga virou uma aba dentro de uma área; os ids das telas não
 * mudaram, então os atalhos entre telas (onNavigate) continuam funcionando.
 */
const navAreas: NavArea[] = [
  { id: 'month', label: 'Visão do mês', icon: LayoutDashboard, tabs: [
    { view: 'story', label: 'História do mês' },
    { view: 'month', label: 'Resumo' },
    { view: 'overview', label: 'Painel completo' },
  ] },
  { id: 'sales', label: 'Vendas', icon: Boxes, tabs: [
    { view: 'sales-products', label: 'Produtos e SKUs' },
    { view: 'sales-period', label: 'Por mês' },
    { view: 'sales-cancel', label: 'Cancelamentos' },
    { view: 'query', label: 'Consulta livre' },
  ] },
  { id: 'ads', label: 'Ads', icon: Megaphone, tabs: [
    { view: 'ads-brand', label: 'Verba por marca' },
    { view: 'ads-budget', label: 'Verba por campanha' },
    { view: 'ads-cpc', label: 'CPC e ROAS objetivo' },
    { view: 'ads-listings', label: 'Anúncios' },
    { view: 'ads-campaigns', label: 'Campanhas' },
    { view: 'advertising', label: 'Publicidade (detalhe)' },
    { view: 'cockpit', label: 'Funil' },
  ] },
  { id: 'result', label: 'Resultado', icon: BarChart3, tabs: [
    { view: 'dre-monthly', label: 'DRE do mês' },
    { view: 'dre', label: 'Por pedido e SKU' },
    { view: 'cashflow', label: 'Fluxo de caixa' },
    { view: 'company-dre', label: 'DRE da empresa' },
  ] },
  { id: 'data', label: 'Custos e dados', icon: Database, tabs: [
    { view: 'import', label: 'Importar planilhas' },
    { view: 'planning', label: 'Custos e despesas' },
    { view: 'settings', label: 'Configurações' },
  ] },
  { id: 'tools', label: 'Ferramentas', icon: Wrench, tabs: [
    { view: 'calculator', label: 'Calculadora' },
    { view: 'promotions', label: 'Promoções' },
    { view: 'skills', label: 'Estratégias' },
    { view: 'indicators', label: 'Tendências' },
    { view: 'analysis', label: 'Análise de produtos' },
    { view: 'skus', label: 'Produtos cadastrados' },
    { view: 'budget', label: 'Envelopes de verba' },
    { view: 'tools', label: 'Outras' },
  ] },
]

function areaOf(view: string): NavArea {
  return navAreas.find((area) => area.tabs.some((tab) => tab.view === view)) ?? navAreas[0]
}

function App() {
  // Assinar o período faz o App (e as telas filhas) renderizar de novo quando ele muda; cada useQuery
  // então recalcula a chave com o período novo (main.tsx) e busca os dados do recorte certo.
  usePeriod()
  const [activeView, setActiveViewState] = useState('story')
  const [lastTab, setLastTab] = useState<Record<string, string>>({})
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('margem')
  const setActiveView = (requested: string) => {
    // Empresa e Configurações viraram seções da mesma tela (formato Cargoos); links antigos continuam valendo.
    let view = requested
    if (requested === 'company' || requested === 'admin') {
      setSettingsSection(requested === 'admin' ? 'sistema' : 'margem')
      view = 'settings'
    }
    setActiveViewState(view)
    setLastTab((current) => ({ ...current, [areaOf(view).id]: view }))
    window.scrollTo?.(0, 0)
  }
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [funnelRange, setFunnelRange] = useState({ from: '', to: '' })
  const [clusterFilter, setClusterFilter] = useState<string | null>(null)
  const [editing, setEditing] = useState<Analysis | null>(null)
  const [showModal, setShowModal] = useState(false)
  const [privacyMode, setPrivacyMode] = useState(false)
  const queryClient = useQueryClient()
  const session = useSession()

  useEffect(() => subscribeEvents((type) => {
    queryClient.invalidateQueries()
    if (type === 'import.committed' || type === 'import.rolled_back') {
      setFunnelRange({ from: '', to: '' })
    }
  }), [queryClient])

  // Consultas do painel antigo só rodam quando ele está aberto: a Visão do mês tem a sua própria.
  const overviewOpen = activeView === 'overview'
  const summaryQuery = useQuery({
    queryKey: ['diagnostics-summary'],
    queryFn: () => api<Summary>('/api/v1/diagnostics/summary'),
  })
  const analysesQuery = useQuery({
    queryKey: ['analyses', clusterFilter],
    queryFn: () =>
      api<Analysis[]>(
        clusterFilter
          ? `/api/v1/analyses?cluster=${encodeURIComponent(clusterFilter)}`
          : '/api/v1/analyses',
      ),
  })
  const companyQuery = useQuery({
    queryKey: ['company-profile'],
    queryFn: () => api<CompanyContext>('/api/v1/company/profile'),
  })
  const companyDreQuery = useQuery({
    queryKey: ['company-dre'],
    enabled: overviewOpen,
    queryFn: () => api<{ totals: { company_profit?: string | null; company_margin_percent?: string | null } }>('/api/v1/company/dre'),
  })
  const deviationsQuery = useQuery({
    queryKey: ['deviations', 'sku'],
    enabled: overviewOpen,
    queryFn: () => api<DeviationReport>('/api/v1/analytics/deviations?dimension=sku'),
  })
  const importedOrdersQuery = useQuery({
    queryKey: ['imported', 'order_items'],
    enabled: overviewOpen,
    queryFn: () => api<ImportedSummary>('/api/v1/analytics/imported-summary?dataset_type=order_items'),
  })
  const importedAdsQuery = useQuery({
    queryKey: ['imported', 'product_ads'],
    enabled: overviewOpen,
    queryFn: () => api<ImportedSummary>('/api/v1/analytics/imported-summary?dataset_type=product_ads'),
  })
  const funnelQuery = useQuery({
    queryKey: ['marketplace-funnel', 'ws_principal', 'loja_oficial', funnelRange.from, funnelRange.to],
    enabled: overviewOpen || activeView === 'advertising',
    queryFn: () => {
      const params = new URLSearchParams({ workspace_id: 'ws_principal', profile_id: 'loja_oficial' })
      if (funnelRange.from) params.set('date_from', funnelRange.from)
      if (funnelRange.to) params.set('date_to', funnelRange.to)
      return api<unknown>(`/api/v1/analytics/conversion-funnel?${params.toString()}`)
        .then((payload) => conversionFunnelSchema.parse(payload))
    },
  })
  const financialQuery = useQuery({
    queryKey: ['financial-overview', 'ws_principal', 'loja_oficial'],
    enabled: overviewOpen,
    queryFn: () => api<unknown>('/api/v1/analytics/financial-overview')
      .then((payload) => financialOverviewSchema.parse(payload)),
  })
  const adminQuery = useQuery({
    queryKey: ['admin-overview', 'ws_principal', 'loja_oficial'],
    enabled: overviewOpen,
    queryFn: () => api<unknown>('/api/v1/analytics/admin-overview')
      .then((payload) => adminOverviewSchema.parse(payload)),
  })

  const decisionStatusMutation = useMutation({
    mutationFn: ({ decision, status }: { decision: AdminDecision; status: AdminDecisionStatus }) =>
      api<{ status: string }>(`/api/v1/analytics/admin-overview/decisions/${decision.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          period_from: adminQuery.data?.period.from ?? null,
          period_to: adminQuery.data?.period.to ?? null,
        }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] })
    },
  })

  const saveMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      editing
        ? api<Analysis>(`/api/v1/analyses/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) })
        : api<Analysis>('/api/v1/analyses', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['analyses'] })
      queryClient.invalidateQueries({ queryKey: ['diagnostics-summary'] })
      queryClient.invalidateQueries({ queryKey: ['skus'] })
      setShowModal(false)
      setEditing(null)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api<{ deleted: boolean }>(`/api/v1/analyses/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['analyses'] })
      queryClient.invalidateQueries({ queryKey: ['diagnostics-summary'] })
      queryClient.invalidateQueries({ queryKey: ['skus'] })
    },
  })

  const summary = summaryQuery.data
  const analyses = analysesQuery.data ?? []

  const revenueChart = useMemo(
    () => {
      const chartable = analyses
        .filter((item) => decimalSign(item.organic_revenue) === 1 || decimalSign(item.current_revenue) === 1)
        .sort((left, right) => compareDecimals(right.total_gross_revenue, left.total_gross_revenue))
        .slice(0, 8)
      return {
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: '#172033',
          borderWidth: 0,
          textStyle: { color: '#ffffff', fontSize: 11 },
          formatter: (input: unknown) => {
            const params = Array.isArray(input) ? input : [input]
            const item = chartable[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
            if (!item) return ''
            const total = item.total_gross_revenue
            return [
              `<strong>${escapeHtml(item.ad_title ?? item.title)}</strong>`,
              `SKU: ${escapeHtml(item.sku ?? 'não informado')}`,
              `Campanha: ${escapeHtml(item.campaign_name ?? 'não informada')}`,
              `Orgânico: ${money(item.organic_revenue)}`,
              `Atribuído a Ads: ${money(item.current_revenue)}`,
              `Total declarado: ${money(total)}`,
            ].join('<br/>')
          },
        },
        legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: '#64748b', fontSize: 11 } },
        grid: { left: 15, right: 15, top: 28, bottom: 62, containLabel: true },
        xAxis: {
          type: 'category',
          data: chartable.map(chartLabel),
          axisLine: { lineStyle: { color: '#e2e8f0' } },
          axisLabel: { color: '#64748b', fontSize: 10, interval: 0, rotate: chartable.length > 4 ? 28 : 0 },
        },
        yAxis: {
          type: 'value',
          name: 'R$ milhares',
          nameTextStyle: { color: '#94a3b8', fontSize: 10, align: 'left' },
          axisLabel: { color: '#94a3b8', fontSize: 10, formatter: (value: number) => compactMoney(value) },
          splitLine: { lineStyle: { color: '#edf1f7' } },
        },
        series: [
          {
            name: 'Orgânico',
            type: 'bar',
            stack: 'receita',
            data: chartable.map((item) => item.organic_revenue),
            itemStyle: { color: '#6366f1' },
            barMaxWidth: 34,
          },
          {
            name: 'Atribuído a Ads',
            type: 'bar',
            stack: 'receita',
            data: chartable.map((item) => item.current_revenue),
            itemStyle: { color: '#22c55e', borderRadius: [5, 5, 0, 0] },
          },
        ],
      }
    },
    [analyses],
  )

  const marginChart = useMemo(
    () => {
      const chartable = analyses
        .slice()
        .sort((left, right) => compareDecimals(right.current_acos_percent, left.current_acos_percent))
        .slice(0, 6)
      return {
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: '#172033',
          borderWidth: 0,
          textStyle: { color: '#ffffff', fontSize: 11 },
          formatter: (input: unknown) => {
            const params = Array.isArray(input) ? input : [input]
            const item = chartable[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
            if (!item) return ''
            const above = compareDecimals(item.current_acos_percent, item.break_even_acos_percent) > 0
            return [
              `<strong>${escapeHtml(item.ad_title ?? item.title)}</strong>`,
              `SKU: ${escapeHtml(item.sku ?? 'não informado')}`,
              `Anúncio: ${escapeHtml(item.campaign_name ?? 'não informada')}`,
              `ACOS real: ${percentPoints(item.current_acos_percent)}`,
              `Break-even: ${percentPoints(item.break_even_acos_percent)}`,
              `Leitura: ${above ? 'ACOS acima do limite — margem corroída' : 'Dentro do limite de equilíbrio'}`,
            ].join('<br/>')
          },
        },
        legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: '#64748b', fontSize: 11 } },
        grid: { left: 12, right: 12, top: 20, bottom: 44, containLabel: true },
        xAxis: {
          type: 'value',
          name: 'pontos percentuais',
          nameTextStyle: { color: '#94a3b8', fontSize: 10 },
          axisLabel: { color: '#94a3b8', formatter: (value: number) => `${value.toFixed(0)}%` },
          splitLine: { lineStyle: { color: '#edf1f7' } },
        },
        yAxis: {
          type: 'category',
          data: chartable.map(chartLabel),
          axisLabel: { color: '#475569', fontSize: 10, width: 140, overflow: 'truncate' },
        },
        series: [
          {
            name: 'ACOS real',
            type: 'bar',
            data: chartable.map((item) => item.current_acos_percent),
            itemStyle: { color: '#6366f1', borderRadius: [0, 5, 5, 0] },
            barWidth: 10,
          },
          {
            name: 'Break-even',
            type: 'scatter',
            symbol: 'diamond',
            symbolSize: 12,
            data: chartable.map((item, index) => [item.break_even_acos_percent, index]),
            itemStyle: { color: '#f97316' },
          },
        ],
      }
    },
    [analyses],
  )

  const openCreate = () => {
    setEditing(null)
    setShowModal(true)
  }

  const openEdit = (item: Analysis) => {
    setEditing(item)
    setShowModal(true)
  }

  const openAnalysisById = (id: string) => {
    api<Analysis>(`/api/v1/analyses/${id}`)
      .then((item) => {
        setEditing(item)
        setShowModal(true)
      })
      .catch(() => {
        window.alert('Não foi possível abrir esta análise. Atualize a página e tente novamente.')
      })
  }

  const activeArea = areaOf(activeView)
  const activeTab = activeArea.tabs.find((tab) => tab.view === activeView)

  return (
    <div className={`app-shell ${sidebarCollapsed ? 'is-collapsed' : ''}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><TrendingUp size={18} /></div>
          <div><strong>Dash Analytics</strong><span>Commerce Intelligence</span></div>
        </div>
        <nav className="nav-list" aria-label="Áreas">
          {navAreas.map((area) => (
            <button
              key={area.id}
              className={activeArea.id === area.id ? 'nav-item active' : 'nav-item'}
              onClick={() => setActiveView(lastTab[area.id] ?? area.tabs[0].view)}
              title={area.label}
            >
              <area.icon size={17} />
              <span className="nav-item__label">{area.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button type="button" className="workspace-switcher" onClick={() => setActiveView('company')}>
            <div className="workspace-avatar">ML</div>
            <div><strong>Loja Principal</strong><span>{companyQuery.data?.tax_regime_label ?? 'Sem regime'}</span></div>
            <ChevronDown size={15} />
          </button>
          <button
            type="button"
            className="sidebar-collapse"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expandir sidebar' : 'Recolher sidebar'}
          >
            {sidebarCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            <span>Recolher sidebar</span>
          </button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              aria-label="Alternar barra lateral"
              title="Alternar barra lateral"
            >
              <PanelLeft size={16} />
            </button>
            <div className="topbar-breadcrumb">
              <span>{activeArea.label}</span>
              <span>›</span>
              <strong>{activeTab?.label ?? activeArea.label}</strong>
            </div>
          </div>
          <div className="topbar-actions">
            <PeriodPicker />
            <span className="topbar-pill" title={companyQuery.data?.tax_regime_label ?? 'Regime não declarado'}>
              <span className="topbar-pill__dot" />
              Loja Principal
            </span>
            <button
              type="button"
              className="icon-button"
              title={privacyMode ? 'Mostrar custos e lucro' : 'Ocultar custos e lucro'}
              aria-label={privacyMode ? 'Mostrar custos e lucro' : 'Ocultar custos e lucro'}
              onClick={() => {
                const next = !privacyMode
                setPrivacyMode(next)
                setMaskSensitiveCosts(next)
                queryClient.invalidateQueries()
              }}
            >
              {privacyMode ? <Eye size={16} /> : <EyeOff size={16} />}
            </button>
            <button
              type="button"
              className="help-button"
              onClick={() => setShowHelp((h) => !h)}
              aria-expanded={showHelp}
            >
              <HelpCircle size={15} /> Ajuda
            </button>
            {session.principal && (
              <span className="topbar-session" title={`${session.principal.operator_id} · ${session.principal.role}`}>
                <strong>{session.principal.name}</strong>
                <button type="button" onClick={() => void session.logout()} aria-label="Sair da sessão">
                  <LogOut size={12} /> Sair
                </button>
              </span>
            )}
          </div>
        </header>

        {activeArea.tabs.length > 1 && (
          <nav className="area-tabs" aria-label={`Abas de ${activeArea.label}`}>
            {activeArea.tabs.map((tab) => (
              <button
                key={tab.view}
                type="button"
                className={tab.view === activeView ? 'area-tab is-active' : 'area-tab'}
                aria-current={tab.view === activeView ? 'page' : undefined}
                onClick={() => setActiveView(tab.view)}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        )}
        {(activeArea.id === 'result' || activeArea.id === 'ads') && activeView !== 'ads-budget' && activeView !== 'ads-brand' && activeView !== 'ads-cpc' && activeView !== 'ads-campaigns' && (
          <DataGapsBanner area={activeArea.id} onNavigate={setActiveView} />
        )}

        {showHelp && (
          <div className="content" style={{ paddingBottom: 0 }}>
            <div className="cg-panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <strong>Guia rápido — Modo Offline / Sem Vínculo</strong>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--ds-text-muted)' }}>
                  1. Importe relatórios CSV/XLSX em <b>Importar Planilhas</b> · 2. Cadastre custos fixos ou COGS em <b>Custos gerais</b> · 3. Simule preços e Ads na <b>Calculadora</b>. Nenhum campo ausente é convertido em zero.
                </p>
              </div>
              <button type="button" className="secondary-button" onClick={() => setShowHelp(false)}>Fechar</button>
            </div>
          </div>
        )}

        {activeView === 'overview' && (
          <Overview
            summary={summary}
            analyses={analyses}
            company={companyQuery.data}
            companyProfit={companyDreQuery.data?.totals.company_profit ?? null}
            deviations={deviationsQuery.data}
            importedOrders={importedOrdersQuery.data}
            importedAds={importedAdsQuery.data}
            funnel={funnelQuery.data}
            funnelLoading={funnelQuery.isLoading}
            funnelError={funnelQuery.isError}
            funnelRange={funnelRange}
            setFunnelRange={setFunnelRange}
            openImports={() => setActiveView('import')}
            financial={financialQuery.data as FinancialOverviewPayload | undefined}
            financialLoading={financialQuery.isLoading}
            admin={adminQuery.data as AdminOverviewPayload | undefined}
            adminLoading={adminQuery.isLoading}
            onDecisionStatus={(decision, status) => decisionStatusMutation.mutate({ decision, status })}
            decisionPendingId={decisionStatusMutation.isPending ? decisionStatusMutation.variables?.decision.id ?? null : null}
            onNavigate={setActiveView}
            revenueChart={revenueChart}
            marginChart={marginChart}
            clusterFilter={clusterFilter}
            setClusterFilter={setClusterFilter}
            openEdit={openEdit}
            deleteItem={(id) => deleteMutation.mutate(id)}
          />
        )}
        {activeView === 'cockpit' && <CockpitView onNavigate={setActiveView} />}
        {activeView === 'indicators' && <IndicatorsView />}
        {activeView === 'tools' && <ToolsView onNavigate={setActiveView} />}
        {activeView === 'skills' && <SkillsView />}
        {activeView === 'dre-monthly' && <PeriodDreView onNavigate={setActiveView} />}
        {activeView === 'cashflow' && <CashFlowView onNavigate={setActiveView} />}
        {activeView === 'calculator' && <CalculatorView />}
        {activeView === 'advertising' && (
          <AdvertisingView
            analyses={analyses}
            company={companyQuery.data}
            marginChart={marginChart}
            openEdit={openEdit}
            funnel={funnelQuery.data}
            funnelLoading={funnelQuery.isLoading}
            funnelError={funnelQuery.isError}
            funnelRange={funnelRange}
            setFunnelRange={setFunnelRange}
            openImports={() => { setFunnelRange({ from: '', to: '' }); setActiveView('import') }}
            onOpenCalculator={() => setActiveView('calculator')}
            onRefresh={() => queryClient.invalidateQueries()}
          />
        )}
        {activeView === 'skus' && (
          <SkuPortfolioView openCreate={openCreate} onOpenAnalysis={openAnalysisById} onNavigate={setActiveView} />
        )}
        {activeView === 'dre' && <OrderDreView onNavigate={setActiveView} />}
        {activeView === 'analysis' && <AnalysisWorkbench />}
        {activeView === 'company-dre' && <CompanyProfileView showForm={false} onNavigate={setActiveView} />}
        {activeView === 'settings' && <SettingsView section={settingsSection} onSection={setSettingsSection} onNavigate={setActiveView} />}
        {activeView === 'planning' && <PlanningView />}
        {activeView === 'budget' && <BudgetManagementView analyses={analyses} company={companyQuery.data} />}
        {activeView === 'promotions' && <Promotions />}
        {activeView === 'import' && <ImportView onNavigate={setActiveView} />}
        {activeView === 'query' && <QueryView onNavigate={setActiveView} />}
        {activeView === 'story' && <StoryView onNavigate={setActiveView} />}
        {activeView === 'month' && <ManagementView onNavigate={setActiveView} />}
        {activeView === 'sales-products' && <QueryView key="sales-products" fixed initialPreset="sku" onNavigate={setActiveView} />}
        {activeView === 'sales-period' && <QueryView key="sales-period" fixed initialPreset="mes" onNavigate={setActiveView} />}
        {activeView === 'sales-cancel' && <QueryView key="sales-cancel" fixed initialPreset="status" onNavigate={setActiveView} />}
        {activeView === 'ads-listings' && <QueryView key="ads-listings" fixed initialPreset="gasto_sem_venda" onNavigate={setActiveView} />}
        {activeView === 'ads-campaigns' && <CampaignsView onNavigate={setActiveView} />}
        {activeView === 'ads-budget' && <AdsBudgetView onNavigate={setActiveView} />}
        {activeView === 'ads-brand' && <BrandBudgetView onNavigate={setActiveView} />}
        {activeView === 'ads-cpc' && <CpcControlView onNavigate={setActiveView} />}
      </main>

      {showModal && (
        <AnalysisModal
          item={editing}
          close={() => { setShowModal(false); setEditing(null) }}
          submit={(payload) => saveMutation.mutate(payload)}
          loading={saveMutation.isPending}
        />
      )}
    </div>
  )
}

function Overview(props: {
  summary?: Summary
  analyses: Analysis[]
  company?: CompanyContext | null
  companyProfit?: string | null
  deviations?: DeviationReport
  importedOrders?: ImportedSummary
  importedAds?: ImportedSummary
  funnel?: MarketplaceFunnel
  funnelLoading: boolean
  funnelError: boolean
  funnelRange: { from: string; to: string }
  setFunnelRange: (range: { from: string; to: string }) => void
  openImports: () => void
  financial?: FinancialOverviewPayload
  financialLoading: boolean
  admin?: AdminOverviewPayload
  adminLoading: boolean
  onDecisionStatus: (decision: AdminDecision, status: AdminDecisionStatus) => void
  decisionPendingId: string | null
  onNavigate: (view: string) => void
  revenueChart: object
  marginChart: object
  clusterFilter: string | null
  setClusterFilter: (value: string | null) => void
  openEdit: (item: Analysis) => void
  deleteItem: (id: string) => void
}) {
  const { summary, analyses, company, companyProfit, deviations, importedOrders, importedAds, funnel, funnelLoading, funnelError, funnelRange, setFunnelRange, openImports, financial, financialLoading, admin, adminLoading, onDecisionStatus, decisionPendingId, onNavigate, revenueChart, marginChart, clusterFilter, setClusterFilter, openEdit, deleteItem } = props
  const [dashTab, setDashTab] = useState<'overview' | 'live' | 'decisions'>('overview')
  const [tableSearch, setTableSearch] = useState('')
  const breakEven = summary?.break_even_acos_percent ?? null
  const campaignNames = useMemo(
    () =>
      Array.from(
        new Set(
          analyses
            .map((item) => item.campaign_name)
            .filter((name): name is string => Boolean(name && name.trim())),
        ),
      ).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [analyses],
  )
  const secondaryKpis = [
    { label: 'TACOS global', value: formatPercent(summary?.global_tacos_percent ?? null), hint: 'Gasto Ads ÷ receita líquida total do perfil.' },
    { label: 'ACOS de equilíbrio', value: formatPercent(breakEven), hint: 'Contribuição pré-Ads ÷ receita Ads · teto sem prejuízo.' },
  ]
  const simple = financial?.simple
  const currency = financial?.currency_code ?? 'BRL'
  const grossRevenue = simple?.gross_revenue ?? financial?.cards.find((card) => card.id === 'gross_revenue')?.value ?? null
  const marginBeforeAds = simple?.margin_before_ads ?? null
  const marginAfterAds = simple?.margin_after_ads ?? null
  const openDecisionCount = admin?.decision_count.open_total ?? 0

  const filteredTableAnalyses = useMemo(() => {
    const term = tableSearch.trim().toLowerCase()
    if (!term) return analyses
    return analyses.filter((item) =>
      `${item.ad_title ?? ''} ${item.title} ${item.sku ?? ''} ${item.campaign_name ?? ''}`.toLowerCase().includes(term),
    )
  }, [analyses, tableSearch])

  const healthReadinessPct = useMemo(() => {
    const items = admin?.data_readiness ?? []
    if (!items.length) return null
    const complete = items.filter((item) => item.status === 'complete_actual').length
    return Math.round((complete / items.length) * 100)
  }, [admin?.data_readiness])

  return (
    <div className="content">
      <header className="cg-dash-head">
        <div>
          <h2>Dashboard</h2>
          <p>Faturamento, pedidos e operacional do Mercado Livre em uma tela.</p>
        </div>
      </header>

      <div className="plan-tabs" role="tablist" aria-label="Abas do Dashboard" style={{ marginBottom: 14 }}>
        <button type="button" className={dashTab === 'overview' ? 'is-active' : ''} onClick={() => setDashTab('overview')}>
          Visão geral
        </button>
        <button type="button" className={dashTab === 'live' ? 'is-active' : ''} onClick={() => setDashTab('live')}>
          Monitoramento <span className="cg-live-dot" aria-hidden="true" />
        </button>
        <button type="button" className={dashTab === 'decisions' ? 'is-active' : ''} onClick={() => setDashTab('decisions')}>
          Decisões &amp; Diário{' '}
          {openDecisionCount > 0 && <span className="cg-badge cg-badge--lime" style={{ marginLeft: 4 }}>{openDecisionCount}</span>}
        </button>
      </div>

      {dashTab === 'live' && <CockpitView onNavigate={onNavigate} />}

      {dashTab === 'decisions' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <DecisionPanel
            data={admin}
            loading={adminLoading}
            companyProfit={companyProfit}
            onDecisionStatus={onDecisionStatus}
            decisionPendingId={decisionPendingId}
            onNavigate={onNavigate}
          />
          <WeeklyJournal campaignNames={campaignNames} />
        </div>
      )}

      {dashTab === 'overview' && (
        <>
          <DataContextBar analyses={analyses} company={company} />

          {/* Cargoos 4-KPI Row */}
          <section className="cg-kpi-4" aria-label="Indicadores principais">
            <article className="cg-kpi-card">
              <div className="cg-kpi-card__head"><span>Faturamento Bruto</span><Info size={13} /></div>
              {grossRevenue == null ? (
                <FrostedEmpty label="Sem faturamento neste período" action={() => onNavigate('import')} />
              ) : (
                <>
                  <strong className="cg-kpi-card__val">{formatMoney(grossRevenue, currency)}</strong>
                  <span className="cg-kpi-card__sub">Reconhecido no período</span>
                </>
              )}
            </article>
            <article className="cg-kpi-card">
              <div className="cg-kpi-card__head"><span>Margem Pré-Ads</span><Info size={13} /></div>
              {marginBeforeAds == null ? (
                <FrostedEmpty label="Complete custos em Custos gerais" action={() => onNavigate('planning')} />
              ) : (
                <>
                  <strong className="cg-kpi-card__val">{formatMoney(marginBeforeAds, currency)}</strong>
                  <span className="cg-kpi-card__sub">Receita − CMV − imposto − tarifa − frete</span>
                </>
              )}
            </article>
            <article className="cg-kpi-card">
              <div className="cg-kpi-card__head"><span>Margem Pós Ads</span><Info size={13} /></div>
              {marginAfterAds == null ? (
                <FrostedEmpty label="Sem lucro calculado neste período" action={() => onNavigate('planning')} />
              ) : (
                <>
                  <strong className="cg-kpi-card__val">{formatMoney(marginAfterAds, currency)}</strong>
                  <span className="cg-kpi-card__sub">Contribuição após mídia</span>
                </>
              )}
            </article>
            <article className="cg-kpi-card">
              <div className="cg-kpi-card__head"><span>Lucro da Empresa</span><Info size={13} /></div>
              {companyProfit == null ? (
                <FrostedEmpty label="Configure imposto/fixo em Empresa" action={() => onNavigate('company')} />
              ) : (
                <>
                  <strong className="cg-kpi-card__val">{formatMoney(companyProfit, currency)}</strong>
                  <span className="cg-kpi-card__sub">Após imposto efetivo e fixo</span>
                </>
              )}
            </article>
          </section>

          {/* Cargoos 2-Column Middle Grid: Resultado dos pedidos + Saúde do negócio */}
          <section className="cg-dash-bento">
            <article className="cg-panel">
              <div className="cg-panel__head">
                <div>
                  <h3>Resultado por SKU / Anúncio</h3>
                  <p>Receita orgânica × atribuída a Ads nas análises declaradas</p>
                </div>
                <span className="panel-action">{analyses.length} SKUs</span>
              </div>
              {analyses.length > 0 ? (
                <ReactECharts option={revenueChart} style={{ height: 265 }} />
              ) : (
                <FrostedEmpty label="Sem dados neste período" action={openImports} />
              )}
            </article>

            <article className="cg-panel">
              <div className="cg-panel__head">
                <div>
                  <h3>Saúde do negócio</h3>
                  <p>Prontidão de dados e pendências abertas da operação</p>
                </div>
                {openDecisionCount > 0 && (
                  <button type="button" className="secondary-button" style={{ height: 28, padding: '0 9px', fontSize: 11 }} onClick={() => setDashTab('decisions')}>
                    {openDecisionCount} pendências →
                  </button>
                )}
              </div>
              {healthReadinessPct == null ? (
                <FrostedEmpty label="Sem dados de prontidão" action={() => onNavigate('import')} />
              ) : (
                <>
                  <div className="cg-health-score">
                    <strong>{healthReadinessPct}</strong>
                    <span>/ 100 prontidão</span>
                  </div>
                  <div className="cg-health-bar" aria-hidden="true">
                    <span className="cg-health-bar__pin" style={{ left: `${healthReadinessPct}%` }} />
                  </div>
                  <div className="cg-health-list">
                    {(admin?.data_readiness ?? []).slice(0, 4).map((item) => (
                      <div key={item.id}>
                        <span>{item.label}</span>
                        <strong>{item.status === 'complete_actual' ? 'Completo' : item.status === 'partial_actual' ? 'Parcial' : 'Indisponível'}</strong>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </article>
          </section>

          {/* Cargoos Bottom Table Card: Anúncios no período */}
          <section className="ads-campaigns-card">
            <div className="ads-campaigns-head">
              <div className="ads-campaigns-title">
                <h3>Anúncios e análises no período</h3>
                <span className="ads-campaigns-count">{filteredTableAnalyses.length}</span>
              </div>
              <div className="ads-campaigns-tools">
                <label className="ads-search-input">
                  <Search size={14} />
                  <input
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Buscar anúncio ou SKU"
                    aria-label="Buscar anúncio ou SKU"
                  />
                </label>
                <button type="button" className="secondary-button" onClick={() => exportAnalysesCsv(filteredTableAnalyses, 'dash-analytics-visao-geral')} disabled={!filteredTableAnalyses.length}>
                  <Download size={14} /> CSV
                </button>
                <button type="button" className="icon-button" onClick={() => window.print()} title="Imprimir / Salvar PDF">
                  <Printer size={15} />
                </button>
              </div>
            </div>
            {filteredTableAnalyses.length === 0 ? (
              <FrostedEmpty label="Nenhum registro neste período" />
            ) : (
              <AnalysisTable analyses={filteredTableAnalyses} openEdit={openEdit} deleteItem={deleteItem} />
            )}
          </section>

          <details className="today-details">
            <summary>Ver leitura financeira detalhada, desvios, funil e bases publicadas</summary>
            <div className="today-details__body">
              <SimpleFinancialOverview data={financial} loading={financialLoading} onNavigate={onNavigate} />
              <AnalysisExportActions analyses={analyses} filePrefix="dash-analytics-visao-geral" reportTitle="Visão geral da operação" />
              <MarketplaceFunnelPanel data={funnel} loading={funnelLoading} error={funnelError} range={funnelRange} onRangeChange={setFunnelRange} onImport={openImports} compact />
              <section className="kpi-grid kpi-grid--secondary">
                {secondaryKpis.map((kpi) => (
                  <article className="kpi-card" key={kpi.label}>
                    <div className="kpi-label">{kpi.label}<span>•</span></div>
                    <div className="kpi-value">{kpi.value}</div>
                    <div className="kpi-change neutral" title={kpi.hint}><Info size={12} /> {kpi.hint}</div>
                  </article>
                ))}
              </section>
              <section className="cluster-grid">
                <ClusterCard title="Campeões" count={summary?.counts_by_cluster.champions ?? 0} tone="green" filter="champion" active={clusterFilter === 'champion'} onClick={setClusterFilter} />
                <ClusterCard title="Escalar verba" count={summary?.counts_by_cluster.opportunity_budget ?? 0} tone="blue" filter="opportunity_budget" active={clusterFilter === 'opportunity_budget'} onClick={setClusterFilter} />
                <ClusterCard title="Otimizar rank" count={summary?.counts_by_cluster.opportunity_rank ?? 0} tone="amber" filter="opportunity_rank" active={clusterFilter === 'opportunity_rank'} onClick={setClusterFilter} />
                <ClusterCard title="Drenos de caixa" count={summary?.counts_by_cluster.drains ?? 0} tone="red" filter="drain" active={clusterFilter === 'drain'} onClick={setClusterFilter} />
              </section>

              {(importedOrders || importedAds) && (
                <section className="panel imported-panel">
                  <div className="imported-head">
                    <div><h2>Bases publicadas</h2><p>Origem: planilhas publicadas · não somadas às análises manuais</p></div>
                    <span>Visualização separada por origem</span>
                  </div>
                  <div className="imported-grid">
                    <div>
                      <strong>Itens de pedidos</strong>
                      {importedOrders?.status === 'partial_actual' ? (
                        <>
                          <span>Receita das linhas: <b>{formatMoney(String(importedOrders.metrics.line_amount ?? null), 'BRL')}</b></span>
                          <span>Unidades: <b>{displayCount(importedOrders.metrics.units)}</b></span>
                          <span>Pedidos: <b>{displayCount(importedOrders.metrics.order_count)}</b></span>
                          <span>Preço médio: <b>{formatMoney(String(importedOrders.metrics.average_item_price ?? null), 'BRL')}</b></span>
                        </>
                      ) : <span>Sem lote ativo publicado.</span>}
                    </div>
                    <div>
                      <strong>Product Ads</strong>
                      {importedAds?.status === 'partial_actual' ? (
                        <>
                          <span>Impressões: <b>{displayCount(importedAds.metrics.impressions)}</b></span>
                          <span>Cliques: <b>{displayCount(importedAds.metrics.clicks)}</b></span>
                          <span>Gasto: <b>{formatMoney(String(importedAds.metrics.spend ?? null), 'BRL')}</b></span>
                          <span>ACOS: <b>{formatPercent(String(importedAds.metrics.acos_percent ?? null))}</b></span>
                        </>
                      ) : <span>Sem lote ativo publicado.</span>}
                    </div>
                  </div>
                  <p className="imported-note">CMV, imposto, frete e margem ficam `unavailable` quando a base não os contém — nenhum valor é preenchido com zero.</p>
                </section>
              )}

              {deviations && (
                <section className="panel deviation-panel">
                  <div className="deviation-head">
                    <div><h2>Desvios que impactam a decisão</h2><p>Frete, devoluções, mídia e concentração de margem · razões entre somas · sem causalidade automática</p></div>
                    <span className="deviation-status">{deviations.coverage.groups} grupos · {deviations.coverage.records} registros</span>
                  </div>
                  <div className="deviation-metrics">
                    <div><span>Frete / receita líquida</span><strong>{formatPercent(deviations.metrics.freight_share_percent?.value ?? null)}</strong><small>{deviations.metrics.freight_share_percent?.formula}</small></div>
                    <div><span>Devoluções / receita bruta</span><strong>{formatPercent(deviations.metrics.returns_share_percent?.value ?? null)}</strong><small>{deviations.metrics.returns_share_percent?.formula}</small></div>
                    <div><span>TACOS do perfil</span><strong>{formatPercent(deviations.metrics.tacos_percent?.value ?? null)}</strong><small>{deviations.metrics.tacos_percent?.formula}</small></div>
                    <div><span>Contribuição pós-Ads</span><strong>{formatMoney(deviations.metrics.contribution_after_ads?.value ?? null, 'BRL')}</strong><small>Soma declarada, não lucro contábil</small></div>
                  </div>
                  <div className="deviation-columns">
                    <div>
                      <h3>Pareto do frete por SKU</h3>
                      <div className="table-wrap"><table><thead><tr><th>SKU</th><th>Frete</th><th>% da receita</th><th>Acumulado</th></tr></thead><tbody>
                        {deviations.freight_pareto.slice(0, 6).map((row) => (
                          <tr key={row.entity_id}><td>{row.entity_id}</td><td>{formatMoney(row.shipping_amount, 'BRL')}</td><td>{formatPercent(row.shipping_share_percent)}</td><td>{formatPercent(row.cumulative_shipping_percent)}</td></tr>
                        ))}
                      </tbody></table></div>
                    </div>
                    <div>
                      <h3>Falsos campeões</h3>
                      <div className="table-wrap"><table><thead><tr><th>SKU</th><th>Receita %</th><th>Lucro %</th></tr></thead><tbody>
                        {deviations.false_champions.map((row) => (
                          <tr key={row.entity_id}><td>{row.entity_id}</td><td>{formatPercent(row.revenue_share_percent)}</td><td>{formatPercent(row.profit_share_percent)}</td></tr>
                        ))}
                      </tbody></table></div>
                    </div>
                  </div>
                  {deviations.deviations.length > 0 && (
                    <ul className="deviation-list">
                      {deviations.deviations.map((item) => (
                        <li key={item.code} className={`deviation-${item.severity}`}>
                          <strong>{item.title}</strong><span>{item.observation}</span><em>{item.decision_support}</em>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="deviation-note">{deviations.interpretation}</p>
                </section>
              )}

              <section className="dashboard-grid">
                <article className="panel chart-panel">
                  <PanelHeader title="ACOS real x break-even" subtitle="ACOS = gasto Ads / receita Ads · break-even = margem pré-Ads / preço · pontos percentuais · grão: anúncio" action="Ver análise" />
                  <ReactECharts option={marginChart} style={{ height: 270 }} />
                </article>
              </section>
            </div>
          </details>
        </>
      )}
    </div>
  )
}

function PanelHeader({ title, subtitle, action }: { title: string; subtitle: string; action: string }) {
  return (
    <div className="panel-header">
      <div><h2>{title}</h2><p>{subtitle}</p></div>
      {action && <span className="panel-action">{action}</span>}
    </div>
  )
}

function MarketplaceFunnelPanel({
  data,
  loading,
  error,
  range,
  onRangeChange: _onRangeChange,
  onImport,
  compact = false,
}: {
  data?: MarketplaceFunnel
  loading: boolean
  error: boolean
  range: { from: string; to: string }
  onRangeChange: (range: { from: string; to: string }) => void
  onImport: () => void
  compact?: boolean
}) {
  const [trendGranularity, setTrendGranularity] = useState<'weekly' | 'monthly'>('weekly')
  const paid = data?.paid
  const scopedMoney = (value: string | null | undefined, currency = data?.paid.currency_code) => {
    return value == null || !currency ? '—' : formatMoney(value, currency)
  }
  const values = [
    { label: 'Impressões', value: paid?.impressions == null ? null : formatInteger(paid.impressions), hint: 'Exibições pagas do anúncio' },
    { label: 'Cliques', value: paid?.clicks == null ? null : formatInteger(paid.clicks), hint: 'Cliques registrados pela fonte' },
    { label: 'Vendas atribuídas (fonte)', value: paid?.attributed_orders == null ? null : formatInteger(paid.attributed_orders), hint: 'Contagem atribuída informada pela origem; não equivale necessariamente a pedidos distintos' },
    ...(paid?.attributed_units == null ? [] : [
      { label: 'Unidades via Ads', value: formatInteger(paid.attributed_units), hint: 'Unidades atribuídas segundo o fato de Ads' },
    ]),
    { label: 'Receita Ads', value: scopedMoney(paid?.attributed_revenue), hint: 'Receita atribuída; não é lucro' },
    ...(!compact ? [
      { label: 'Receita Ads direta', value: scopedMoney(paid?.direct_attributed_revenue), hint: 'Mesmo produto atribuído pela fonte; exige divisão completa em todas as linhas' },
      { label: 'Receita Ads indireta', value: scopedMoney(paid?.indirect_attributed_revenue), hint: 'Outros produtos atribuídos pela fonte; exige divisão completa em todas as linhas' },
      ...(paid?.direct_attributed_units == null ? [] : [
        { label: 'Unidades Ads diretas', value: formatInteger(paid.direct_attributed_units), hint: 'Unidades diretas informadas em todas as linhas da origem' },
      ]),
      ...(paid?.indirect_attributed_units == null ? [] : [
        { label: 'Unidades Ads indiretas', value: formatInteger(paid.indirect_attributed_units), hint: 'Unidades indiretas informadas em todas as linhas da origem' },
      ]),
      { label: 'CTR', value: formatPercent(paid?.ctr_percent ?? null, { decimals: 2 }), hint: 'Cliques ÷ impressões' },
      { label: 'Contagem Ads / clique', value: formatPercent(paid?.conversion_percent ?? null, { decimals: 2 }), hint: 'Contagem atribuída informada pela fonte ÷ cliques' },
      { label: 'Contagem Ads / impressão', value: formatPercent(paid?.orders_per_impression_percent ?? null, { decimals: 2 }), hint: 'Contagem atribuída informada pela fonte ÷ impressões' },
      { label: 'Gasto em Ads', value: scopedMoney(paid?.spend), hint: 'Gasto registrado pela fonte' },
      { label: 'ROAS', value: paid?.roas_multiple == null ? '—' : multiple(paid.roas_multiple), hint: 'Receita atribuída ÷ gasto' },
      { label: 'ACOS', value: formatPercent(paid?.acos_percent ?? null), hint: 'Gasto ÷ receita atribuída' },
      { label: 'CPC', value: scopedMoney(paid?.cpc), hint: 'Gasto ÷ cliques' },
    ] : []),
  ]
  const sourceLabel = data?.ads_source === 'imported_product_ads'
    ? 'Relatório Product Ads importado'
    : data?.ads_source === 'ads_daily'
      ? 'Fatos de Ads publicados no perfil'
      : 'Sem dados de Ads publicados'
  // O período vem do seletor do topo; range só guarda o que outras telas ainda passam.
  void range
  const periodLabel = (period: { from: string | null; to: string | null } | undefined) =>
    period?.from && period.to ? `${period.from} a ${period.to}` : 'Sem período disponível'
  const adsDateBasis = data?.ads_source === 'imported_product_ads'
    ? 'Data presente no relatório Product Ads'
    : data?.ads_source === 'ads_daily'
      ? `Data do fato diário de Ads${data.ads_metric_grain ? ` · grão: ${data.ads_metric_grain}` : ''}`
      : 'Nenhuma base de Ads publicada'
  const trendRows = data?.ads_time_series[trendGranularity] ?? []
  const trendOption = {
    animation: false,
    tooltip: { trigger: 'axis' },
    legend: { top: 4, textStyle: { color: '#69758a', fontSize: 10 } },
    grid: { left: 58, right: 20, top: 38, bottom: 46 },
    xAxis: {
      type: 'category',
      data: trendRows.map((row) => row.label),
      axisLabel: { color: '#8792a4', fontSize: 9, rotate: trendRows.length > 8 ? 25 : 0 },
      axisLine: { lineStyle: { color: '#e8ebf2' } },
    },
    yAxis: {
      type: 'value',
      name: data?.paid.currency_code ?? '',
      nameTextStyle: { color: '#8792a4', fontSize: 9 },
      axisLabel: { color: '#8792a4', fontSize: 9 },
      splitLine: { lineStyle: { color: '#f0f2f6' } },
    },
    series: [
      { name: 'Receita atribuída a Ads', type: 'bar', data: trendRows.map((row) => row.attributed_revenue ?? '-') },
      { name: 'Investimento em Ads', type: 'bar', data: trendRows.map((row) => row.spend ?? '-') },
    ],
  }

  return (
    <section className={`panel marketplace-funnel ${compact ? 'is-compact' : ''}`} aria-label="Métricas do marketplace">
      <div className="marketplace-funnel-header">
        <div>
          <span className="section-kicker">DADOS DO MARKETPLACE</span>
          <h2>{compact ? 'Publicidade em um olhar' : 'Do anúncio ao pedido'}</h2>
          <p>{sourceLabel} · período escolhido no topo · etapas ausentes não são estimadas</p>
        </div>
      </div>

      {loading ? <p className="funnel-state">Carregando métricas do período…</p> : error ? (
        <p className="funnel-state is-error">Não foi possível consultar as métricas agora. Tente novamente mais tarde.</p>
      ) : (
        <>
          <div className="marketplace-source-periods" aria-label="Períodos por base de dados">
            <div><span>Publicidade</span><strong>{periodLabel(data?.ads_source_period)}</strong><small>{adsDateBasis}</small></div>
            <div><span>Vendas</span><strong>{periodLabel(data?.sales_source_period)}</strong><small>Data do pedido na origem importada; não é data de liquidação</small></div>
            <div className="is-unavailable"><span>Liberação de dinheiro</span><strong>Sem dados importados</strong><small>A data de liberação/liquidação não consta nas origens ativas</small></div>
          </div>
          <div className="marketplace-metric-grid">
            {values.map((item) => (
              <article className="marketplace-metric" key={item.label} title={item.hint}>
                <span>{item.label}<Info size={13} aria-label={item.hint} /></span>
                <strong className={item.value === 'Indisponível' ? 'is-unavailable' : ''}>{item.value ?? '—'}</strong>
                {!compact && <small>{item.hint}</small>}
              </article>
            ))}
          </div>

          {!compact && (
            <section className="marketplace-trend" aria-label="Evolução de publicidade por período">
              <div className="marketplace-trend-heading">
                <div><h3>Evolução de Ads por período</h3><p>Valores agrupados no servidor; semanas começam na segunda-feira.</p></div>
                <div className="marketplace-trend-controls" role="group" aria-label="Agrupar tendência por">
                  <button type="button" className={trendGranularity === 'weekly' ? 'active' : ''} onClick={() => setTrendGranularity('weekly')}>Semana</button>
                  <button type="button" className={trendGranularity === 'monthly' ? 'active' : ''} onClick={() => setTrendGranularity('monthly')}>Mês</button>
                </div>
              </div>
              {!trendRows.length ? <p className="marketplace-trend-empty">Sem fatos de Ads datados neste período.</p> : (
                <>
                  {data?.paid.currency_coverage_complete
                    ? <ReactECharts option={trendOption} style={{ height: 250 }} />
                    : <p className="marketplace-trend-empty">Moeda ausente ou incompatível; valores monetários ficam indisponíveis até reimportar declarando a moeda. Contagens e taxas continuam visíveis.</p>}
                  <div className="table-wrap marketplace-trend-table">
                    <table>
                      <thead><tr><th>Período</th><th>Receita Ads</th><th>Investido</th><th>Unidades Ads</th><th>Unid. diretas</th><th>Unid. indiretas</th><th>Receita direta</th><th>Receita indireta</th><th>ACOS</th><th>ROAS</th><th>CTR</th><th>Contagem / clique</th></tr></thead>
                      <tbody>{trendRows.map((row) => (
                        <tr key={`${row.period_start}-${row.period_end}`} title={`Dados observados de ${row.data_from} a ${row.data_to}; ${row.days_with_data} dias com dados`}>
                          <td>{row.label}<small>{row.data_from} a {row.data_to} · {row.days_with_data} dias</small></td>
                          <td>{scopedMoney(row.attributed_revenue)}</td><td>{scopedMoney(row.spend)}</td>
                          <td>{row.attributed_units == null ? '—' : formatInteger(row.attributed_units)}</td>
                          <td>{row.direct_attributed_units == null ? '—' : formatInteger(row.direct_attributed_units)}</td>
                          <td>{row.indirect_attributed_units == null ? '—' : formatInteger(row.indirect_attributed_units)}</td>
                          <td>{scopedMoney(row.direct_attributed_revenue)}</td><td>{scopedMoney(row.indirect_attributed_revenue)}</td>
                          <td>{formatPercent(row.acos_percent)}</td><td>{row.roas_multiple == null ? '—' : multiple(row.roas_multiple)}</td>
                          <td>{formatPercent(row.ctr_percent, { decimals: 2 })}</td><td>{formatPercent(row.conversion_percent, { decimals: 2 })}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                  <p className="marketplace-trend-footnote">Períodos sem fatos não são preenchidos com zero. Receita total da conta, receita não atribuída a Ads e TACOS exigem vendas completas na mesma moeda e período; não são inferidos deste relatório.</p>
                </>
              )}
            </section>
          )}

          {!compact && data?.stages.length ? (
            <div className="marketplace-stages" aria-label="Etapas do funil de publicidade">
              {data.stages.slice(0, 3).map((stage, index) => {
                const width = index === 0 ? 100 : stage.conversion_from_previous_percent
                  ? Math.min(100, Math.max(4, Number(stage.conversion_from_previous_percent)))
                  : 0
                const formatted = stage.unit === 'money'
                  ? scopedMoney(stage.value == null ? null : String(stage.value))
                  : stage.value == null ? '—' : formatInteger(Number(stage.value))
                return (
                  <div className="marketplace-stage" key={stage.key}>
                    <div className="marketplace-stage-label"><span>{stage.label}</span><strong>{stage.available ? formatted : 'Indisponível'}</strong></div>
                    <div className="marketplace-stage-track"><span style={{ width: `${width}%` }} /></div>
                    {index > 0 && <small>{stage.conversion_from_previous_percent == null ? 'Taxa indisponível' : `${formatPercent(stage.conversion_from_previous_percent)} desde a etapa anterior`}</small>}
                  </div>
                )
              })}
              <p>Os valores diretos e indiretos seguem a classificação da origem e podem não somar toda a receita atribuída. Atribuição de Ads não prova venda incremental; receita de vendas e dinheiro liberado são períodos distintos.</p>
            </div>
          ) : null}

          {!data || data.status === 'unavailable' ? (
            <div className="marketplace-empty"><div><strong>Importe seus dados para liberar este painel</strong><span>Sem arquivo de Ads ativo, métricas e conversões permanecem indisponíveis.</span></div><button type="button" className="secondary-button" onClick={onImport}>Importar dados</button></div>
          ) : (
            <div className="marketplace-data-note">
              <span>{data.mixed_currency ? 'Moedas distintas' : data.status === 'partial_actual' ? 'Cobertura parcial' : 'Dados disponíveis'}</span>
              {data.paid.mixed_currency || data.published.mixed_currency
                ? 'Uma das origens mistura moedas; seus totais monetários ficam indisponíveis.'
                : data.mixed_currency
                ? 'Ads e vendas usam moedas diferentes; não compare os valores nem calcule TACOS neste escopo.'
                : data.paid.rows > 0 && (!data.paid.currency_code || !data.paid.currency_coverage_complete)
                ? 'A moeda de Ads está ausente em parte ou em todo o lote. Reimporte o arquivo declarando a moeda para exibir valores monetários.'
                : data.published.orders !== null && !data.published.currency_coverage_complete
                ? 'A moeda está ausente em parte ou em todo o relatório de vendas; receita consolidada e TACOS ficam indisponíveis.'
                : data.published.net_revenue == null
                ? 'Vendas publicadas não disponíveis; TACOS e dependência de Ads ficam indisponíveis neste recorte.'
                : 'TACOS permanece indisponível sem confirmação de cobertura completa das vendas do perfil. Ads e vendas aparecem separados; a atribuição pode ter janelas diferentes.'}
              {data.warnings.filter((warning) => warning.includes('mais de um grão')).map((warning) => <p key={warning}>{warning}</p>)}
            </div>
          )}
          {!compact && data?.decision_highlights.length ? (
            <div className="marketplace-decisions"><strong>O que merece atenção</strong>{data.decision_highlights.slice(0, 3).map((item) => <p key={item.title}><b>{item.title}:</b> {item.decision_support}</p>)}</div>
          ) : null}
        </>
      )}
    </section>
  )
}

function AnalysisExportActions({
  analyses,
  filePrefix,
  reportTitle,
}: {
  analyses: Analysis[]
  filePrefix: string
  reportTitle: string
}) {
  return (
    <section className="analysis-export-toolbar" aria-label="Exportar análise">
      <div>
        <strong>Leve este painel para a decisão</strong>
        <span>O PDF inclui a visualização atual; o CSV traz os dados detalhados e as ações sugeridas.</span>
      </div>
      <h2 className="print-report-title">{reportTitle}</h2>
      <div className="analysis-export-buttons">
        <button className="secondary-button" disabled={!analyses.length} onClick={() => exportAnalysesCsv(analyses, filePrefix)}>
          <Download size={14} /> Baixar dados CSV
        </button>
        <button className="primary-button" onClick={() => window.print()}>
          <Printer size={14} /> Salvar painel em PDF
        </button>
      </div>
    </section>
  )
}

function ClusterCard({
  title,
  count,
  tone,
  filter,
  active,
  onClick,
}: {
  title: string
  count: number
  tone: string
  filter: string
  active: boolean
  onClick: (value: string | null) => void
}) {
  return (
    <button className={`cluster-card ${tone} ${active ? 'selected' : ''}`} onClick={() => onClick(active ? null : filter)}>
      <span className="cluster-dot" />
      <div><strong>{title}</strong><span>{count} {count === 1 ? 'análise' : 'análises'}</span></div>
      <BarChart3 size={18} />
    </button>
  )
}

function AnalysisTable({
  analyses,
  openEdit,
  deleteItem,
}: {
  analyses: Analysis[]
  openEdit: (item: Analysis) => void
  deleteItem?: (id: string) => void
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Anúncio / SKU</th><th>Modalidade</th><th>Receita Ads</th><th>Gasto Ads</th><th>ACOS</th><th>Break-even</th><th>Lucro pós-Ads</th><th>Status</th><th>Próximo passo</th><th></th>
          </tr>
        </thead>
        <tbody>
          {analyses.map((item) => (
            <tr key={item.id}>
              <td>
                <div className="product-cell"><div className="product-avatar">{(item.sku ?? item.title).slice(0, 2).toUpperCase()}</div><div><strong>{item.ad_title ?? item.title}</strong><span>{item.sku ?? 'SKU não informado'}</span></div></div>
              </td>
              <td><span className={`listing-badge ${item.listing_type}`}>{item.listing_type === 'premium' ? 'Premium' : 'Clássico'}</span></td>
              <td>{money(item.current_revenue)}</td>
              <td>{money(item.current_spend)}</td>
              <td><strong>{percentPoints(item.current_acos_percent)}</strong></td>
              <td>{percentPoints(item.break_even_acos_percent)}</td>
              <td className={decimalSign(item.contribution_after_ads) !== -1 ? 'positive-value' : 'negative-value'}>{money(item.contribution_after_ads)}</td>
              <td><StatusBadge cluster={item.health_cluster} /></td>
              <td className="analysis-action-cell">{recommendedActionLabel(item.recommended_action)}</td>
              <td>
                <div className="row-actions">
                  <button title="Editar" onClick={() => openEdit(item)}>Editar</button>
                  {deleteItem && (
                    <button title="Excluir" className="delete-button" onClick={() => { if (confirm('Excluir esta análise?')) deleteItem(item.id) }}>Excluir</button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function StatusBadge({ cluster }: { cluster: Analysis['health_cluster'] }) {
  const labels = { champion: 'Campeão', drain: 'Dreno', opportunity_budget: 'Escalar verba', opportunity_rank: 'Otimizar rank' }
  return <span className={`status-badge ${cluster}`}>{labels[cluster]}</span>
}

function Promotions() {
  const [form, setForm] = useState({
    sku_or_title: 'Produto em análise',
    original_price: 199.9,
    cogs: 105,
    platform_fee_percent: 16,
    seller_shipping: 18,
    packaging_cost: 3,
    tax_rate_percent: 6,
    min_company_margin_percent: 12,
    proposed_discount_percent: 10,
    marketplace_cofunded_percent: 0,
    current_monthly_units: 100,
  })

  const simulation = useMutation({
    mutationFn: (payload: typeof form) =>
      api<Promotion>('/api/v1/promotions/simulate', { method: 'POST', body: JSON.stringify(payload) }),
  })

  const update = (key: keyof typeof form, value: string | number) => {
    setForm((current) => ({ ...current, [key]: typeof value === 'string' ? value : Number(value) }))
    simulation.reset()
  }

  const result = simulation.data
  const exportScenario = () => {
    if (!result) return
    const rows: Array<[string, string | number | null]> = [
      ['Produto / SKU', form.sku_or_title],
      ['Preço original', form.original_price],
      ['COGS unitário', form.cogs],
      ['Tarifa marketplace (%)', form.platform_fee_percent],
      ['Frete do vendedor', form.seller_shipping],
      ['Embalagem', form.packaging_cost],
      ['Imposto (%)', form.tax_rate_percent],
      ['Margem mínima (%)', form.min_company_margin_percent],
      ['Desconto proposto (%)', form.proposed_discount_percent],
      ['Cofinanciamento (%)', form.marketplace_cofunded_percent],
      ['Vendas mensais atuais', form.current_monthly_units],
      ['Veredito', result.verdict_badge],
      ['Preço promocional efetivo', result.effective_seller_price],
      ['Preço promocional proposto', result.proposed_promo_price],
      ['Preço piso permitido', result.min_allowed_promo_price],
      ['Margem atual (%)', result.original_margin_percent],
      ['Margem promocional (%)', result.promo_margin_percent],
      ['Aumento de volume de equilíbrio (%)', result.breakeven_volume_increase_percent],
      ['Armadilha de taxa fixa', result.has_fixed_fee_trap ? 'Sim' : 'Não'],
      ['Fundamento', result.rationale],
    ]
    const contents = `\ufeff${[['Campo', 'Valor'], ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`
    saveDownload(
      new Blob([contents], { type: 'text/csv;charset=utf-8' }),
      `dash-analytics-cenario-promocao-${new Date().toISOString().slice(0, 10)}.csv`,
    )
  }
  const fields: Array<[keyof typeof form, string, string]> = [
    ['sku_or_title', 'Produto / SKU', 'text'],
    ['original_price', 'Preço original', 'number'],
    ['cogs', 'COGS unitário', 'number'],
    ['platform_fee_percent', 'Tarifa do marketplace', 'number'],
    ['seller_shipping', 'Frete do vendedor', 'number'],
    ['packaging_cost', 'Embalagem', 'number'],
    ['tax_rate_percent', 'Imposto', 'number'],
    ['min_company_margin_percent', 'Margem mínima', 'number'],
    ['proposed_discount_percent', 'Desconto promocional', 'number'],
    ['marketplace_cofunded_percent', 'Cofinanciamento ML', 'number'],
    ['current_monthly_units', 'Vendas mensais', 'number'],
  ]

  return (
    <div className="content">
      <section className="toolbar-card">
        <div><h2>Simulador da Central de Promoções</h2><p>Teste margem, desconto e cofinanciamento antes da ativação</p></div>
        {result && <span className={`promotion-verdict ${result.verdict.toLowerCase()}`}>{result.verdict_badge}</span>}
      </section>
      <section className="promotion-layout">
        <article className="panel promotion-form">
          <PanelHeader title="Premissas da promoção" subtitle="Dados de custo e oferta" action="Recalcular" />
          <div className="form-grid">
            {fields.map(([key, label, type]) => (
              <label key={key}><span>{label}</span><input type={type} value={form[key]} onChange={(event) => update(key, event.target.value)} /></label>
            ))}
          </div>
          <p className="marketplace-missing-note">Visitas orgânicas e estoque vendável ainda não têm uma base publicada nesta tela; esses indicadores ficam indisponíveis até existir uma fonte compatível.</p>
          <button className="primary-button full" disabled={simulation.isPending} onClick={() => simulation.mutate(form)}>
            <CircleDollarSign size={17} /> {simulation.isPending ? 'Calculando...' : 'Simular promoção'}
          </button>
        </article>
        <article className="panel promotion-result">
          <PanelHeader title="Resultado financeiro" subtitle="Cálculo em tempo real" action="Auditar" />
          {result ? (
            <div className="result-content">
              <div className="margin-compare">
                <div><span>Margem atual</span><strong>{percentPoints(result.original_margin_percent)}</strong></div>
                <div className="arrow">→</div>
                <div><span>Margem promocional</span><strong>{percentPoints(result.promo_margin_percent)}</strong></div>
              </div>
              {result.has_fixed_fee_trap && <div className="risk-alert"><Zap size={16} /><div><strong>Armadilha de R$ 79 detectada</strong><span>O preço promocional cruza a faixa de taxa fixa.</span></div></div>}
              <div className="result-metrics">
                <div><span>Preço promocional</span><strong>{money(result.proposed_promo_price)}</strong></div>
                <div><span>Preço piso</span><strong>{money(result.min_allowed_promo_price)}</strong></div>
                <div><span>Aumento necessário</span><strong>{result.breakeven_volume_increase_percent == null ? '—' : percentPoints(result.breakeven_volume_increase_percent)}</strong></div>
              </div>
              <section className="promotion-decision-points">
                <h3>Pontos importantes para decisão</h3>
                <p className="rationale">{result.rationale}</p>
                {result.breakeven_volume_increase_percent == null && <p className="decision-note">Não há volume de equilíbrio calculável com estas premissas; não interprete o campo indisponível como zero.</p>}
                <div className="promotion-assumptions">
                  <strong>Premissas aplicadas</strong>
                  <span>Preço original: {money(form.original_price)} · COGS: {money(form.cogs)} · Frete seller: {money(form.seller_shipping)}</span>
                  <span>Tarifa: {form.platform_fee_percent}% · Imposto: {form.tax_rate_percent}% · Desconto: {form.proposed_discount_percent}% · Cofinanciamento: {form.marketplace_cofunded_percent}%</span>
                  <span>Margem mínima configurada: {form.min_company_margin_percent}% · Vendas mensais informadas: {form.current_monthly_units}</span>
                </div>
              </section>
              <div className="analysis-export-buttons promotion-export-actions">
                <button className="secondary-button" onClick={exportScenario}><Download size={14} /> Baixar cenário CSV</button>
                <button className="primary-button" onClick={() => window.print()}><Printer size={14} /> Salvar análise em PDF</button>
              </div>
            </div>
          ) : (
            <div className="empty-result"><Sparkles size={30} /><strong>Configure e simule uma promoção</strong><span>O resultado financeiro será calculado pelo motor oficial.</span></div>
          )}
          {simulation.error && <div className="import-error" role="alert">{simulation.error.message}</div>}
        </article>
      </section>
    </div>
  )
}

function ImportView({ onNavigate }: { onNavigate?: (view: string) => void } = {}) {
  const [file, setFile] = useState<File | null>(null)
  const [profile, setProfile] = useState<ImportProfile | null>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [sheetName, setSheetName] = useState('')
  const [tableName, setTableName] = useState('')
  const [numberFormat, setNumberFormat] = useState('pt-BR')
  const [currencyCode, setCurrencyCode] = useState('BRL')
  const [datasetType, setDatasetType] = useState<'product_ads' | 'order_items'>('product_ads')
  const [headerConfirmed, setHeaderConfirmed] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [publishMessage, setPublishMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [exportLoading, setExportLoading] = useState(false)
  const [exportError, setExportError] = useState('')
  const [knowledgeQuestion, setKnowledgeQuestion] = useState('')
  const knowledgeMutation = useMutation({
    mutationFn: (question: string) => api<KnowledgeAnswer>(
      '/api/v1/analytics/knowledge/query',
      { method: 'POST', body: JSON.stringify({ question }) },
    ),
  })

  const fieldOptions = datasetType === 'product_ads'
    ? [
        { key: 'date', label: 'Data do relatório', required: true },
        { key: 'clicks', label: 'Cliques', required: true },
        { key: 'impressions', label: 'Impressões', required: true },
        { key: 'spend', label: 'Gasto / custo', required: true },
        { key: 'attributed_revenue', label: 'Receita atribuída', required: true },
        { key: 'attributed_orders', label: 'Contagem de vendas atribuídas (origem)', required: true },
        { key: 'report_row_type', label: 'Tipo da linha (daily/total)', required: false },
        { key: 'direct_attributed_revenue', label: 'Receita direta', required: false },
        { key: 'direct_attributed_orders', label: 'Contagem de vendas diretas', required: false },
        { key: 'indirect_attributed_revenue', label: 'Receita indireta', required: false },
        { key: 'indirect_attributed_orders', label: 'Contagem de vendas indiretas', required: false },
        { key: 'currency_code', label: 'Moeda da linha', required: false },
        { key: 'campaign_id', label: 'ID da campanha', required: false },
        { key: 'ad_group_id', label: 'ID do grupo', required: false },
        { key: 'ad_id', label: 'ID do anúncio', required: false },
      ]
    : [
        { key: 'order_id', label: 'ID do pedido', required: true },
        { key: 'order_date', label: 'Data do pedido', required: true },
        { key: 'sku', label: 'SKU', required: false },
        { key: 'product_name', label: 'Produto', required: false },
        { key: 'quantity', label: 'Quantidade', required: true },
        { key: 'unit_price', label: 'Preço unitário', required: false },
        { key: 'total_amount', label: 'Total da linha (não total do pedido)', required: false },
        { key: 'order_item_id', label: 'ID estável do item', required: false },
        { key: 'order_status', label: 'Status do pedido', required: false },
      ]

  const previewFile = async (selected: File, nextSheet = '', nextTable = '') => {
    setLoading(true)
    setError('')
    setExportError('')
    setResult(null)
    try {
      const form = new FormData()
      form.append('file', selected)
      if (nextSheet) form.append('sheet_name', nextSheet)
      if (nextTable) form.append('table_name', nextTable)
      const response = await fetch('/api/v1/imports/preview', { method: 'POST', body: form })
      notifyIfUnauthorized(response)
      const nextProfile = await readUploadResponse<ImportProfile>(response)
      const nextMapping: Record<string, string> = {}
      nextProfile.columns.forEach((column) => {
        if (column.suggested_field && !Object.values(nextMapping).includes(column.name)) {
          nextMapping[column.suggested_field] = column.name
        }
      })
      setFile(selected)
      setProfile(nextProfile)
      setMapping(nextMapping)
      setSheetName(nextProfile.selected_sheet ?? '')
      setTableName(nextProfile.selected_table ?? '')
      setHeaderConfirmed(selected.name.toLowerCase().endsWith('.csv') || Boolean(nextProfile.selected_table))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Não foi possível ler o arquivo.')
      setProfile(null)
    } finally {
      setLoading(false)
    }
  }

  const processAds = async () => {
    if (!file) return
    setLoading(true)
    setError('')
    setExportError('')
    setResult(null)
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('mapping_json', JSON.stringify(mapping))
      form.append('number_format', numberFormat)
      form.append('currency_code', currencyCode)
      if (sheetName) form.append('sheet_name', sheetName)
      if (tableName) form.append('table_name', tableName)
      const endpoint = datasetType === 'product_ads'
        ? '/api/v1/imports/validate-product-ads'
        : '/api/v1/imports/validate-order-items'
      const response = await fetch(endpoint, { method: 'POST', body: form })
      notifyIfUnauthorized(response)
      setResult(await readUploadResponse<ImportResult>(response))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Não foi possível validar o arquivo.')
    } finally {
      setLoading(false)
    }
  }

  const publishBatch = async () => {
    if (!file) return
    setPublishMessage('')
    const form = new FormData()
    form.append('file', file)
    form.append('dataset_type', datasetType)
    form.append('mapping_json', JSON.stringify(mapping))
    form.append('number_format', numberFormat)
    form.append('currency_code', currencyCode)
    if (sheetName) form.append('sheet_name', sheetName)
    if (tableName) form.append('table_name', tableName)
    const response = await fetch('/api/v1/datasets/commit', { method: 'POST', body: form })
    notifyIfUnauthorized(response)
    const body = await response.json().catch(() => null)
    const detail = body?.detail
    const message = typeof detail === 'string' ? detail : detail?.message
    setPublishMessage(response.ok
      ? `Lote ${body?.batch_id} publicado · ${body?.rows_valid} linha(s) válida(s) · ${body?.rows_quarantined} em quarentena.`
      : String(message ?? 'Não foi possível publicar o lote.'))
  }

  const exportAnalysis = async () => {
    if (!file || result?.status !== 'validated') return
    setExportLoading(true)
    setExportError('')
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('dataset_type', datasetType)
      form.append('mapping_json', JSON.stringify(mapping))
      form.append('number_format', numberFormat)
      form.append('currency_code', currencyCode)
      if (sheetName) form.append('sheet_name', sheetName)
      if (tableName) form.append('table_name', tableName)
      const response = await fetch('/api/v1/imports/export-report', { method: 'POST', body: form })
      notifyIfUnauthorized(response)
      if (!response.ok) {
        await readUploadResponse<never>(response)
        throw new Error('Não foi possível gerar o pacote desta análise.')
      }
      const fileName = `dash-analytics-${datasetType}-analysis.zip`
      saveDownload(await response.blob(), fileName)
    } catch (requestError) {
      setExportError(requestError instanceof Error ? requestError.message : 'Não foi possível exportar a análise.')
    } finally {
      setExportLoading(false)
    }
  }

  const handleFile = (selected?: File) => {
    if (!selected) return
    void previewFile(selected)
  }

  const askKnowledge = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    knowledgeMutation.mutate(knowledgeQuestion.trim())
  }

  const availableTables = profile?.tables_by_sheet[sheetName] ?? []
  const requiredMapped = fieldOptions.filter((field) => field.required).every((field) => mapping[field.key])
  const salesAmountMapped = datasetType === 'product_ads'
    || Boolean(mapping.unit_price || mapping.total_amount)
  const canProcess = Boolean(file && profile && requiredMapped && salesAmountMapped && headerConfirmed)

  return (
    <div className="content">
      <MlReportImport onOpenQueries={onNavigate ? () => onNavigate('query') : undefined} />
      <InboxPanel />
      <section className="import-intro">
        <div><div className="eyebrow">OUTRAS PLANILHAS · MAPEAMENTO MANUAL</div><h2>Para outros arquivos, mapeie as colunas e revise antes de publicar</h2><p>O arquivo é lido sem alteração. Escolha um tipo suportado; campos e números são validados antes do relatório.</p></div>
        <div className="import-intro-actions">
          <label><span>Tipo de base</span><select value={datasetType} onChange={(event) => {
            const nextDataset = event.target.value as 'product_ads' | 'order_items'
            const allowedFields = new Set(nextDataset === 'product_ads'
              ? ['date', 'clicks', 'impressions', 'spend', 'attributed_revenue', 'attributed_orders', 'report_row_type', 'direct_attributed_revenue', 'direct_attributed_orders', 'indirect_attributed_revenue', 'indirect_attributed_orders', 'campaign_id', 'ad_group_id', 'ad_id', 'currency_code']
              : ['order_id', 'order_date', 'sku', 'product_name', 'quantity', 'unit_price', 'total_amount', 'order_item_id', 'order_status'])
            const nextMapping: Record<string, string> = {}
            profile?.columns.forEach((column) => {
              const field = column.suggested_field
              if (field && allowedFields.has(field) && !Object.values(nextMapping).includes(column.name)) {
                nextMapping[field] = column.name
              }
            })
            setDatasetType(nextDataset)
            setMapping(nextMapping)
            setResult(null)
          }}><option value="product_ads">Relatório Product Ads</option><option value="order_items">Itens de pedidos/vendas</option></select></label>
          <span className="local-only-badge">Sem chamadas ao Mercado Livre</span>
        </div>
      </section>
      <section className="import-flow">
        <article className="panel import-step">
          <div className="step-heading"><span>1</span><div><h3>Selecionar relatório</h3><p>CSV ou XLSX · até 10 MB e 50 mil linhas</p></div></div>
          <label className="import-dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); handleFile(event.dataTransfer.files[0]) }}>
            <input type="file" accept=".csv,.xlsx" onChange={(event) => handleFile(event.target.files?.[0])} />
            <div className="upload-icon"><Upload size={24} /></div>
            <strong>{loading ? 'Lendo e perfilando arquivo...' : file?.name ?? 'Escolha ou arraste um arquivo'}</strong>
            <span>{profile ? `${profile.row_count.toLocaleString('pt-BR')} linhas · ${profile.headers.length} colunas` : 'CSV / XLSX. Não é necessário alterar os tipos no Excel.'}</span>
            {!loading && <em>Procurar arquivo</em>}
          </label>
          {profile && profile.worksheets.length > 0 && (
            <div className="source-selectors">
              <label><span>Aba</span><select value={sheetName} onChange={(event) => { setTableName(''); if (file) void previewFile(file, event.target.value) }}>{profile.worksheets.map((sheet) => <option key={sheet}>{sheet}</option>)}</select></label>
              <label><span>Tabela nomeada (opcional)</span><select value={tableName} onChange={(event) => { if (file) void previewFile(file, sheetName, event.target.value) }}><option value="">Usar intervalo da aba</option>{availableTables.map((table) => <option key={table}>{table}</option>)}</select></label>
            </div>
          )}
          {profile && file?.name.toLowerCase().endsWith('.xlsx') && !tableName && (
            <label className="header-confirm"><input type="checkbox" checked={headerConfirmed} onChange={(event) => setHeaderConfirmed(event.target.checked)} /><span>Confirmo que a primeira linha exibida abaixo contém os cabeçalhos da tabela.</span></label>
          )}
          {profile && (
            <div className="source-selectors">
          <label className="number-format-select"><span>Formato numérico do arquivo</span><select value={numberFormat} onChange={(event) => { setNumberFormat(event.target.value); setResult(null) }}><option value="pt-BR">Português (Brasil): 1.234,56</option><option value="en-US">Internacional: 1,234.56</option></select></label>
          <label className="number-format-select"><span>Moeda da origem</span><select value={currencyCode} onChange={(event) => { setCurrencyCode(event.target.value); setResult(null) }}><option value="BRL">BRL · Real</option><option value="USD">USD · Dólar</option><option value="EUR">EUR · Euro</option></select></label>
            </div>
          )}
        </article>

        <article className="panel import-step">
          <div className="step-heading"><span>2</span><div><h3>Revisar campos e amostra</h3><p>Confirme o significado das colunas; tipos inferidos são sugestões.</p></div></div>
          {!profile ? <div className="step-empty">O perfil do arquivo e a prévia aparecerão após selecioná-lo.</div> : (
            <>
              <div className="import-context">
                <span className="import-context__item">
                  Cabeçalho na linha <strong>{profile.header_row_number}</strong>
                </span>
                <span className="import-context__item">
                  Período:{' '}
                  <strong>
                    {profile.period.from && profile.period.to
                      ? `${profile.period.from} a ${profile.period.to}`
                      : 'não identificado'}
                  </strong>
                  {profile.period.source && <em> ({profile.period.source})</em>}
                </span>
                <span className="import-context__item import-context__item--muted">
                  Confira antes de importar; a origem não é alterada.
                </span>
              </div>
              <div className="column-map">
                {fieldOptions.map((field) => (
                  <label key={field.key}>
                    <span>{field.label}{field.required && <b> obrigatório</b>}</span>
                    <select value={mapping[field.key] ?? ''} onChange={(event) => { setMapping((current) => ({ ...current, [field.key]: event.target.value })); setResult(null) }}>
                      <option value="">Não mapear</option>{profile.headers.map((header) => <option key={header} value={header}>{header}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <div className="profile-table-wrap">
                <table className="profile-table"><thead><tr>{profile.columns.map((column) => <th key={column.name}>{column.name}<span>{column.inferred_type} · {Math.round(column.confidence * 100)}%</span></th>)}</tr></thead>
                  <tbody>{profile.preview.map((row, index) => <tr key={index}>{profile.headers.map((header) => <td key={header}>{String(row[header] ?? '—')}</td>)}</tr>)}</tbody>
                </table>
              </div>
              {profile.warnings.map((warning) => <div className="import-warning" key={warning}>{warning}</div>)}
            </>
          )}
        </article>
      </section>

      <div className="import-action-row">
        {error && <div className="import-error" role="alert">{error}</div>}
        <button className="primary-button" disabled={!canProcess || loading} onClick={() => void processAds()}>
          <Activity size={16} /> {loading ? 'Validando...' : datasetType === 'product_ads' ? 'Validar e gerar relatório Product Ads' : 'Validar e analisar itens de pedidos'}
        </button>
      </div>

      {result && (
        <section className="panel import-outcome">
          <PanelHeader title={result.status === 'validated' ? 'Relatório validado' : 'Importação bloqueada'} subtitle={`${result.row_count} linhas · SHA-256 ${result.file_hash.slice(0, 16)}…`} action={result.reconciliation_status === 'not_applicable' ? 'Sem total de controle' : result.reconciliation_passed ? 'Reconciliação aprovada' : 'Revisar dados'} />
          {result.status === 'validated' && result.decision_highlights && (
            <section className="decision-highlights" aria-labelledby="decision-highlights-title">
              <div className="decision-highlights-heading">
                <div><h3 id="decision-highlights-title">Pontos importantes para decisão</h3><p>Observações derivadas somente dos campos validados; não presumem causalidade nem lucro.</p></div>
              </div>
              <div className="decision-highlights-grid">
                {result.decision_highlights.map((highlight) => (
                  <article className={`decision-highlight ${highlight.severity}`} key={highlight.title}>
                    <span>{highlight.severity === 'limitation' ? 'Limite' : highlight.severity === 'attention' ? 'Atenção' : 'Achado'}</span>
                    <strong>{highlight.title}</strong>
                    <p>{highlight.observation}</p>
                    <small>{highlight.decision_support}</small>
                  </article>
                ))}
              </div>
            </section>
          )}
          {result.status === 'validated' && result.metrics && datasetType === 'product_ads' && result.metrics.spend !== undefined && (
            <>
              <div className="import-metric-grid">
                <div><span>Gasto Ads</span><strong>{exactMoney(result.metrics.spend)}</strong></div>
                <div><span>Receita atribuída</span><strong>{exactMoney(result.metrics.attributed_revenue ?? '0')}</strong></div>
                <div><span>ACOS recalculado</span><strong>{result.metrics.acos_percent == null ? '—' : `${exactDecimal(result.metrics.acos_percent, 2)}%`}</strong></div>
                <div><span>ROAS recalculado</span><strong>{result.metrics.roas == null ? '—' : `${exactDecimal(result.metrics.roas, 2)}x`}</strong></div>
                <div><span>Cliques / impressões</span><strong>{(result.metrics.clicks ?? 0).toLocaleString('pt-BR')} / {(result.metrics.impressions ?? 0).toLocaleString('pt-BR')}</strong></div>
                <div><span>Contagem atribuída</span><strong>{(result.metrics.attributed_orders ?? 0).toLocaleString('pt-BR')}</strong></div>
              </div>
              <div className="import-lineage"><strong>Grão identificado:</strong> {result.grain} · <strong>Cobertura:</strong> {result.coverage} · {result.daily_rows} linhas diárias e {result.control_rows} linha(s) de controle.</div>
            </>
          )}
          {result.status === 'validated' && result.metrics?.line_revenue !== undefined && (
            <>
              <div className="import-metric-grid">
                <div><span>Valor somado das linhas</span><strong>{exactMoney(result.metrics.line_revenue)}</strong></div>
                <div><span>Pedidos distintos</span><strong>{(result.metrics.order_count ?? 0).toLocaleString('pt-BR')}</strong></div>
                <div><span>Itens / linhas</span><strong>{(result.metrics.line_count ?? 0).toLocaleString('pt-BR')}</strong></div>
                <div><span>Quantidade</span><strong>{exactDecimal(result.metrics.quantity ?? '0', 2)}</strong></div>
                <div><span>Período da base</span><strong>{result.period?.from ?? '—'} a {result.period?.to ?? '—'}</strong></div>
                <div><span>Linhas sem SKU</span><strong>{(result.metrics.missing_sku_rows ?? 0).toLocaleString('pt-BR')}</strong></div>
              </div>
              {result.top_skus && result.top_skus.length > 0 && <div className="table-wrap import-result-table"><table><thead><tr><th>SKU</th><th>Pedidos</th><th>Quantidade</th><th>Valor das linhas</th></tr></thead><tbody>{result.top_skus.map((row, index) => <tr key={`${row.sku}-${index}`}><td>{row.sku ?? 'Sem SKU'}</td><td>{row.order_count}</td><td>{exactDecimal(row.quantity, 2)}</td><td>{exactMoney(row.line_revenue)}</td></tr>)}</tbody></table></div>}
            </>
          )}
          {result.errors && result.errors.length > 0 && <div className="import-errors-list">{result.errors.map((rowError, index) => <div key={`${rowError.row_number}-${index}`}>Linha {rowError.row_number}{rowError.field ? ` · ${rowError.field}` : ''}: {rowError.message}</div>)}{result.errors_truncated && <span>Exibindo os primeiros 200 erros.</span>}</div>}
          {result.warnings.map((warning) => <div className="import-warning" key={warning}>{warning}</div>)}
          {result.status === 'validated' && (
            <div className="analysis-export-panel">
              <div><strong>Leve o resultado para a tomada de decisão</strong><span>O pacote contém resumo, dados normalizados, série temporal, pontos de decisão e proveniência.</span></div>
              <div className="analysis-export-buttons">
                <button className="secondary-button" onClick={() => void publishBatch()}><Upload size={14} /> Publicar lote validado</button>
                <button className="secondary-button" onClick={() => window.print()}><Printer size={14} /> Salvar relatório em PDF</button>
                <button className="primary-button" disabled={exportLoading} onClick={() => void exportAnalysis()}>
                  <Download size={14} /> {exportLoading ? 'Preparando arquivos...' : 'Baixar dados analisados'}
                </button>
              </div>
            </div>
          )}
          {publishMessage && <div className="import-warning" role="status">{publishMessage}</div>}
          {exportError && <div className="import-error" role="alert">{exportError}</div>}
          <div className="not-persisted-notice">A prévia não altera o modelo analítico. Publicar o lote grava os fatos normalizados no SQLite local com hash, quarentena e possibilidade de rollback; a integração desses fatos aos dashboards é a próxima etapa.</div>
        </section>
      )}

      <SkuCostAnalysisPanel />
      <CombineFilesPanel />

      <section className="panel knowledge-panel" aria-labelledby="knowledge-title">
        <div className="knowledge-heading">
          <div className="upload-icon"><Sparkles size={20} /></div>
          <div>
            <h3 id="knowledge-title">Ajuda fundamentada</h3>
            <p>Consulte definições, fórmulas e limites dos catálogos aprovados do projeto.</p>
          </div>
        </div>
        <form className="knowledge-form" onSubmit={askKnowledge}>
          <input
            aria-label="Pergunta sobre métricas ou análises"
            maxLength={500}
            value={knowledgeQuestion}
            onChange={(event) => setKnowledgeQuestion(event.target.value)}
            placeholder="Ex.: Como interpretar ACOS e ROAS?"
          />
          <button className="primary-button" disabled={knowledgeMutation.isPending || knowledgeQuestion.trim().length < 3}>
            <Sparkles size={15} />{knowledgeMutation.isPending ? 'Consultando...' : 'Consultar catálogos'}
          </button>
        </form>
        <p className="knowledge-boundary">Busca local com fontes citadas. Não envia arquivos a serviços externos nem calcula/substitui os resultados do pipeline.</p>
        {knowledgeMutation.error && <div className="knowledge-error" role="alert">{knowledgeMutation.error.message}</div>}
        {knowledgeMutation.data && (
          <div className="knowledge-answer" role="status">
            <strong>{knowledgeMutation.data.status === 'grounded' ? 'Resposta baseada em fontes' : 'Contexto insuficiente'}</strong>
            <p>{knowledgeMutation.data.answer}</p>
            {knowledgeMutation.data.sources.length > 0 && (
              <details>
                <summary>Fontes recuperadas ({knowledgeMutation.data.sources.length})</summary>
                <ul>
                  {knowledgeMutation.data.sources.map((source) => (
                    <li key={source.source_id}>
                      <strong>{source.title}</strong>
                      <span>{source.source_path}</span>
                      <p>{source.excerpt}</p>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

function SpreadsheetSourcePicker({
  title,
  source,
  onChange,
  onError,
}: {
  title: string
  source: JoinSource
  onChange: (source: JoinSource) => void
  onError: (message: string) => void
}) {
  const [loading, setLoading] = useState(false)

  const inspectFile = async (file: File, sheetName = '', tableName = '') => {
    onError('')
    onChange({ ...source, file, profile: null, sheetName, tableName, key: '' })
    setLoading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      if (sheetName) form.append('sheet_name', sheetName)
      if (tableName) form.append('table_name', tableName)
      const response = await fetch('/api/v1/imports/preview', { method: 'POST', body: form })
      notifyIfUnauthorized(response)
      const profile = await readUploadResponse<ImportProfile>(response)
      const stableFieldPriority = ['sku', 'seller_sku', 'order_id', 'order_item_id', 'ad_id', 'campaign_id']
      const key = stableFieldPriority
        .map((field) => profile.columns.find((column) =>
          column.suggested_field === field && column.is_identifier && !column.sensitive,
        )?.name)
        .find((column): column is string => Boolean(column))
        ?? profile.columns.find((column) => column.is_identifier && !column.sensitive)?.name
        ?? ''
      onChange({
        ...source,
        file,
        profile,
        sheetName: profile.selected_sheet ?? '',
        tableName: profile.selected_table ?? '',
        key,
        headerConfirmed: file.name.toLowerCase().endsWith('.csv') || Boolean(profile.selected_table),
      })
    } catch (requestError) {
      onChange({ ...source, file, profile: null, sheetName, tableName, key: '', headerConfirmed: false })
      onError(requestError instanceof Error ? requestError.message : 'Não foi possível ler esta base.')
    } finally {
      setLoading(false)
    }
  }

  const availableTables = source.profile?.tables_by_sheet[source.sheetName] ?? []
  const selectedKey = source.profile?.columns.find((column) => column.name === source.key)
  const needsHeaderConfirmation = Boolean(
    source.profile && source.file?.name.toLowerCase().endsWith('.xlsx') && !source.tableName,
  )

  return (
    <article className="panel combine-source">
      <div className="step-heading">
        <span>{title === 'Base A' ? 'A' : 'B'}</span>
        <div><h3>{title}</h3><p>CSV/XLSX · até 10 MB e 50 mil linhas</p></div>
      </div>
      <label className="combine-file-input">
        <span>Selecionar arquivo</span>
        <input
          type="file"
          accept=".csv,.xlsx"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void inspectFile(file)
          }}
        />
        <strong>{loading ? 'Perfilando base...' : source.file?.name ?? 'Escolher CSV ou XLSX'}</strong>
      </label>
      {source.profile && source.file && (
        <>
          {source.profile.worksheets.length > 0 && (
            <div className="combine-source-selectors">
              <label><span>Aba</span>
                <select
                  value={source.sheetName}
                  onChange={(event) => {
                    if (source.file) void inspectFile(source.file, event.target.value)
                  }}
                >
                  {source.profile.worksheets.map((sheet) => <option key={sheet}>{sheet}</option>)}
                </select>
              </label>
              <label><span>Tabela nomeada</span>
                <select
                  value={source.tableName}
                  onChange={(event) => {
                    if (source.file) void inspectFile(source.file, source.sheetName, event.target.value)
                  }}
                >
                  <option value="">Intervalo da aba</option>
                  {availableTables.map((table) => <option key={table}>{table}</option>)}
                </select>
              </label>
            </div>
          )}
          <label className="combine-control">
            <span>Coluna de chave estável</span>
            <select
              value={source.key}
              onChange={(event) => onChange({ ...source, key: event.target.value })}
            >
              <option value="">Selecione uma chave</option>
              {source.profile.columns.map((column) => (
                column.is_identifier && !column.sensitive
                  ? <option key={column.name} value={column.name}>{column.name} · {column.inferred_type}</option>
                  : null
              ))}
            </select>
          </label>
          <label className="combine-control">
            <span>Formato numérico desta base</span>
            <select
              value={source.numberFormat}
              onChange={(event) => onChange({ ...source, numberFormat: event.target.value as JoinSource['numberFormat'] })}
            >
              <option value="pt-BR">Português (Brasil): 1.234,56</option>
              <option value="en-US">Internacional: 1,234.56</option>
            </select>
          </label>
          <div className="combine-profile-summary">
            {source.profile.row_count.toLocaleString('pt-BR')} linhas · {source.profile.headers.length} colunas
            {selectedKey && <span> · Chave: {selectedKey.name} ({selectedKey.distinct_count} valores distintos)</span>}
          </div>
          {needsHeaderConfirmation && (
            <label className="header-confirm">
              <input
                type="checkbox"
                checked={source.headerConfirmed}
                onChange={(event) => onChange({ ...source, headerConfirmed: event.target.checked })}
              />
              <span>Confirmo que a primeira linha da amostra contém os cabeçalhos.</span>
            </label>
          )}
          <div className="profile-table-wrap combine-profile-preview">
            <table className="profile-table">
              <thead><tr>{source.profile.headers.slice(0, 6).map((header) => <th key={header}>{header}</th>)}</tr></thead>
              <tbody>{source.profile.preview.slice(0, 3).map((row, index) => (
                <tr key={index}>{source.profile?.headers.slice(0, 6).map((header) => (
                  <td key={header}>{String(row[header] ?? '—')}</td>
                ))}</tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </article>
  )
}

function CombineFilesPanel() {
  const emptySource = (): JoinSource => ({
    file: null,
    profile: null,
    sheetName: '',
    tableName: '',
    key: '',
    numberFormat: 'pt-BR',
    headerConfirmed: false,
  })
  const [left, setLeft] = useState<JoinSource>(emptySource)
  const [right, setRight] = useState<JoinSource>(emptySource)
  const [cardinality, setCardinality] = useState<CombinePreview['relationship']['cardinality']>('many_to_one')
  const [sameSourceConfirmed, setSameSourceConfirmed] = useState(false)
  const [relationshipConfirmed, setRelationshipConfirmed] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const mutation = useMutation({
    mutationFn: async () => {
      if (!left.file || !right.file || !left.key || !right.key) {
        throw new Error('Selecione as duas bases e uma chave para cada arquivo.')
      }
      const form = new FormData()
      form.append('left_file', left.file)
      form.append('right_file', right.file)
      form.append('left_key', left.key)
      form.append('right_key', right.key)
      form.append('cardinality', cardinality)
      form.append('same_source_confirmed', String(sameSourceConfirmed))
      form.append('relationship_confirmed', String(relationshipConfirmed))
      form.append('left_number_format', left.numberFormat)
      form.append('right_number_format', right.numberFormat)
      if (left.sheetName) form.append('left_sheet_name', left.sheetName)
      if (left.tableName) form.append('left_table_name', left.tableName)
      if (right.sheetName) form.append('right_sheet_name', right.sheetName)
      if (right.tableName) form.append('right_table_name', right.tableName)
      const response = await fetch('/api/v1/imports/combine-preview', { method: 'POST', body: form })
      notifyIfUnauthorized(response)
      return readUploadResponse<CombinePreview>(response)
    },
  })
  const canCombine = Boolean(
    left.file && left.profile && left.key && right.file && right.profile && right.key
      && sameSourceConfirmed && relationshipConfirmed
      && (!left.file.name.toLowerCase().endsWith('.xlsx') || left.tableName || left.headerConfirmed)
      && (!right.file.name.toLowerCase().endsWith('.xlsx') || right.tableName || right.headerConfirmed),
  )
  const updateLeft = (source: JoinSource) => {
    const sourceChanged = left.file !== source.file
      || left.sheetName !== source.sheetName
      || left.tableName !== source.tableName
    const relationshipChanged = sourceChanged || left.key !== source.key
    setLeft(source)
    if (sourceChanged) setSameSourceConfirmed(false)
    if (relationshipChanged) setRelationshipConfirmed(false)
    mutation.reset()
    setUploadError('')
  }
  const updateRight = (source: JoinSource) => {
    const sourceChanged = right.file !== source.file
      || right.sheetName !== source.sheetName
      || right.tableName !== source.tableName
    const relationshipChanged = sourceChanged || right.key !== source.key
    setRight(source)
    if (sourceChanged) setSameSourceConfirmed(false)
    if (relationshipChanged) setRelationshipConfirmed(false)
    mutation.reset()
    setUploadError('')
  }
  const updateCardinality = (value: CombinePreview['relationship']['cardinality']) => {
    setCardinality(value)
    setRelationshipConfirmed(false)
    mutation.reset()
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setUploadError('')
    mutation.mutate()
  }
  const errorMessage = uploadError || (mutation.error instanceof Error ? mutation.error.message : '')
  const preview = mutation.data

  return (
    <section className="panel combine-panel" aria-labelledby="combine-title">
      <div className="combine-header">
        <div>
          <div className="eyebrow">PREPARAÇÃO PYTHON + SQL</div>
          <h3 id="combine-title">Combinar duas bases exportadas</h3>
          <p>Relacione arquivos do mesmo perfil por uma chave confirmada e gere uma prévia tabular em DuckDB.</p>
        </div>
        <span className="local-only-badge">Somente em memória</span>
      </div>
      <div className="combine-sources">
        <SpreadsheetSourcePicker
          title="Base A"
          source={left}
          onChange={updateLeft}
          onError={setUploadError}
        />
        <SpreadsheetSourcePicker
          title="Base B"
          source={right}
          onChange={updateRight}
          onError={setUploadError}
        />
      </div>
      <form onSubmit={submit}>
        <div className="combine-settings">
          <label className="combine-control">
            <span>Cardinalidade esperada</span>
            <select
              value={cardinality}
              onChange={(event) => updateCardinality(event.target.value as CombinePreview['relationship']['cardinality'])}
            >
              <option value="one_to_one">1:1 · chave única nos dois arquivos</option>
              <option value="many_to_one">N:1 · Base A repete; Base B é única</option>
              <option value="one_to_many">1:N · Base A é única; Base B repete</option>
            </select>
          </label>
          <div className="combine-confirmations">
            <label><input type="checkbox" checked={sameSourceConfirmed} onChange={(event) => { setSameSourceConfirmed(event.target.checked); mutation.reset() }} />
              <span>Confirmo que ambas as bases pertencem ao mesmo vendedor, site e perfil operacional.</span>
            </label>
            <label><input type="checkbox" checked={relationshipConfirmed} onChange={(event) => { setRelationshipConfirmed(event.target.checked); mutation.reset() }} />
              <span>Confirmo que as chaves selecionadas identificam a mesma entidade nos dois arquivos.</span>
            </label>
          </div>
        </div>
        <p className="combine-policy">A junção exata preserva registros sem correspondência. Relações N:N são bloqueadas; não há fuzzy join nem soma automática entre grãos diferentes.</p>
        {errorMessage && <div className="combine-error" role="alert">{errorMessage}</div>}
        <div className="combine-submit">
          <button className="primary-button" disabled={!canCombine || mutation.isPending}>
            <Activity size={15} />{mutation.isPending ? 'Preparando em SQL...' : 'Combinar e validar relação'}
          </button>
        </div>
      </form>
      {preview && (
        <div className="combine-result" role="status">
          <div className="combine-result-heading">
            <div><h4>DataFrame temporário preparado · {preview.query_engine}</h4><p>Grão resultante: {preview.relationship.grain}</p></div>
            <strong>{preview.dataframe.row_count.toLocaleString('pt-BR')} linhas</strong>
          </div>
          <div className="combine-reconciliation">
            <span>{preview.reconciliation.matched_rows.toLocaleString('pt-BR')} correspondências</span>
            <span>{preview.reconciliation.unmatched_left_rows.toLocaleString('pt-BR')} sem par na Base A</span>
            <span>{preview.reconciliation.unmatched_right_rows.toLocaleString('pt-BR')} sem par na Base B</span>
            <span>{preview.reconciliation.passed ? 'Reconciliação aprovada' : 'Revisar reconciliação'}</span>
          </div>
          <div className="profile-table-wrap combine-output-table">
            <table className="profile-table">
              <thead><tr>{preview.dataframe.columns.map((column) => (
                <th key={column.name} title={column.original_name ?? column.name}>
                  {column.name}<span>{column.data_type}{column.redacted ? ' · redigido' : ''}</span>
                </th>
              ))}</tr></thead>
              <tbody>{preview.dataframe.preview_rows.map((row, index) => (
                <tr key={index}>{preview.dataframe.columns.map((column) => (
                  <td key={column.name}>{String(row[column.name] ?? '—')}</td>
                ))}</tr>
              ))}</tbody>
            </table>
          </div>
          {preview.warnings.map((warning) => <div className="import-warning" key={warning}>{warning}</div>)}
          <div className="not-persisted-notice">Prévia limitada a {preview.dataframe.preview_limit} linhas. O DataFrame é descartado ao final da requisição; ainda não há publicação ou consulta posterior em banco persistente.</div>
        </div>
      )}
    </section>
  )
}

function SkuCostAnalysisPanel() {
  const emptySource = (): JoinSource => ({
    file: null,
    profile: null,
    sheetName: '',
    tableName: '',
    key: '',
    numberFormat: 'pt-BR',
    headerConfirmed: false,
  })
  const salesFields: MappingField[] = [
    { key: 'order_id', label: 'ID do pedido', required: true },
    { key: 'order_date', label: 'Data do pedido', required: true },
    { key: 'sku', label: 'SKU exato', required: true },
    { key: 'quantity', label: 'Quantidade', required: true },
    { key: 'order_item_id', label: 'ID do item (se houver)' },
    { key: 'order_status', label: 'Status do pedido (se houver)' },
    { key: 'currency_code', label: 'Moeda na linha (se houver)' },
  ]
  const costFields: MappingField[] = [
    { key: 'sku', label: 'SKU exato', required: true },
    { key: 'valid_from', label: 'Custo vigente desde', required: true },
    { key: 'cogs', label: 'Custo unitário (COGS)', required: true },
    { key: 'product_name', label: 'Nome do produto (opcional)' },
    { key: 'currency_code', label: 'Moeda na linha (se houver)' },
  ]
  const [sales, setSales] = useState<JoinSource>(emptySource)
  const [costs, setCosts] = useState<JoinSource>(emptySource)
  const [salesMapping, setSalesMapping] = useState<Record<string, string>>({})
  const [costsMapping, setCostsMapping] = useState<Record<string, string>>({})
  const [salesValueField, setSalesValueField] = useState<'unit_price' | 'total_amount'>('unit_price')
  const [currencyCode, setCurrencyCode] = useState('BRL')
  const [sameProfileConfirmed, setSameProfileConfirmed] = useState(false)
  const [skuRelationshipConfirmed, setSkuRelationshipConfirmed] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const mutation = useMutation({
    mutationFn: async () => {
      if (!sales.file || !costs.file) throw new Error('Selecione os arquivos de vendas e de custos.')
      const salesValueMapping = { ...salesMapping }
      delete salesValueMapping.unit_price
      delete salesValueMapping.total_amount
      salesValueMapping[salesValueField] = salesMapping[salesValueField] ?? ''
      const form = new FormData()
      form.append('sales_file', sales.file)
      form.append('costs_file', costs.file)
      form.append('sales_mapping_json', JSON.stringify(salesValueMapping))
      form.append('costs_mapping_json', JSON.stringify(costsMapping))
      form.append('sales_number_format', sales.numberFormat)
      form.append('costs_number_format', costs.numberFormat)
      form.append('currency_code', currencyCode)
      if (sales.sheetName) form.append('sales_sheet_name', sales.sheetName)
      if (sales.tableName) form.append('sales_table_name', sales.tableName)
      if (costs.sheetName) form.append('costs_sheet_name', costs.sheetName)
      if (costs.tableName) form.append('costs_table_name', costs.tableName)
      const response = await fetch('/api/v1/imports/sku-cost-preview', { method: 'POST', body: form })
      notifyIfUnauthorized(response)
      return readUploadResponse<SkuCostPreview>(response)
    },
  })
  const updateSales = (source: JoinSource) => {
    if (source.profile && source.profile !== sales.profile) {
      const suggestions = suggestedFieldMapping(source.profile, [
        ...salesFields,
        { key: 'unit_price', label: 'Preço unitário' },
        { key: 'total_amount', label: 'Valor total da linha' },
      ])
      const nextValueField = suggestions.total_amount ? 'total_amount' : 'unit_price'
      setSalesMapping(suggestions)
      setSalesValueField(nextValueField)
    }
    const sourceChanged = source.file !== sales.file
      || source.sheetName !== sales.sheetName
      || source.tableName !== sales.tableName
    if (sourceChanged) {
      setSameProfileConfirmed(false)
      setSkuRelationshipConfirmed(false)
    }
    setSales(source)
    mutation.reset()
    setUploadError('')
  }
  const updateCosts = (source: JoinSource) => {
    if (source.profile && source.profile !== costs.profile) {
      setCostsMapping(suggestedFieldMapping(source.profile, costFields))
    }
    const sourceChanged = source.file !== costs.file
      || source.sheetName !== costs.sheetName
      || source.tableName !== costs.tableName
    if (sourceChanged) {
      setSameProfileConfirmed(false)
      setSkuRelationshipConfirmed(false)
    }
    setCosts(source)
    mutation.reset()
    setUploadError('')
  }
  const validSpreadsheetSelection = (source: JoinSource) => Boolean(
    source.profile && source.file
      && (!source.file.name.toLowerCase().endsWith('.xlsx') || source.tableName || source.headerConfirmed),
  )
  const requiredSalesMapped = ['order_id', 'order_date', 'sku', 'quantity', salesValueField]
    .every((field) => salesMapping[field])
  const requiredCostsMapped = ['sku', 'valid_from', 'cogs'].every((field) => costsMapping[field])
  const canAnalyze = Boolean(
    validSpreadsheetSelection(sales) && validSpreadsheetSelection(costs)
      && requiredSalesMapped && requiredCostsMapped
      && sameProfileConfirmed && skuRelationshipConfirmed,
  )
  const updateSalesMapping = (mapping: Record<string, string>) => {
    if (mapping.sku !== salesMapping.sku) setSkuRelationshipConfirmed(false)
    setSalesMapping(mapping)
    mutation.reset()
  }
  const updateCostsMapping = (mapping: Record<string, string>) => {
    if (mapping.sku !== costsMapping.sku) setSkuRelationshipConfirmed(false)
    setCostsMapping(mapping)
    mutation.reset()
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setUploadError('')
    mutation.mutate()
  }
  const result = mutation.data
  const errorMessage = uploadError || (mutation.error instanceof Error ? mutation.error.message : '')

  return (
    <section className="panel combine-panel sku-cost-panel" aria-labelledby="sku-cost-title">
      <div className="combine-header">
        <div>
          <div className="eyebrow">TESTE COM DADOS DO VENDEDOR · SEM VÍNCULO</div>
          <h3 id="sku-cost-title">Vendas por SKU com histórico de COGS</h3>
          <p>Relacione duas planilhas por SKU exato e aplique o último custo vigente na data de cada pedido.</p>
        </div>
        <span className="local-only-badge">Sem API · Sem persistência</span>
      </div>
      <div className="combine-sources">
        <div>
          <SpreadsheetSourcePicker title="Vendas" source={sales} onChange={updateSales} onError={setUploadError} />
          {sales.profile && (
            <div className="sku-cost-mapping">
              <label className="combine-control">
                <span>Valor informado por item</span>
                <select
                  value={salesValueField}
                  onChange={(event) => {
                    setSalesValueField(event.target.value as 'unit_price' | 'total_amount')
                    mutation.reset()
                  }}
                >
                  <option value="unit_price">Preço unitário × quantidade</option>
                  <option value="total_amount">Valor total da linha</option>
                </select>
              </label>
              <ColumnMappingEditor
                profile={sales.profile}
                fields={[...salesFields, {
                  key: salesValueField,
                  label: salesValueField === 'unit_price' ? 'Preço unitário' : 'Valor total da linha',
                  required: true,
                }]}
                mapping={salesMapping}
                onChange={updateSalesMapping}
              />
            </div>
          )}
        </div>
        <div>
          <SpreadsheetSourcePicker title="Histórico de custos" source={costs} onChange={updateCosts} onError={setUploadError} />
          {costs.profile && (
            <div className="sku-cost-mapping">
              <ColumnMappingEditor
                profile={costs.profile}
                fields={costFields}
                mapping={costsMapping}
                onChange={updateCostsMapping}
              />
            </div>
          )}
        </div>
      </div>
      <form onSubmit={submit}>
        <div className="combine-settings">
          <label className="combine-control">
            <span>Moeda declarada para os dois arquivos</span>
            <select value={currencyCode} onChange={(event) => {
              setCurrencyCode(event.target.value)
              setSameProfileConfirmed(false)
              mutation.reset()
            }}>
              <option value="BRL">BRL · Real</option>
              <option value="USD">USD · Dólar</option>
              <option value="EUR">EUR · Euro</option>
            </select>
          </label>
          <div className="combine-confirmations">
            <label>
              <input type="checkbox" checked={sameProfileConfirmed} onChange={(event) => { setSameProfileConfirmed(event.target.checked); mutation.reset() }} />
              <span>Confirmo que as duas bases pertencem ao mesmo vendedor, site, perfil e moeda.</span>
            </label>
            <label>
              <input type="checkbox" checked={skuRelationshipConfirmed} onChange={(event) => { setSkuRelationshipConfirmed(event.target.checked); mutation.reset() }} />
              <span>Confirmo que os SKUs são chaves exatas equivalentes nas duas bases; não usar título como vínculo.</span>
            </label>
          </div>
        </div>
        <p className="combine-policy">A análise preserva status, não filtra cancelamentos/devoluções e não deduz tarifas, frete, impostos ou Ads. O resultado após COGS não é margem nem lucro.</p>
        {errorMessage && <div className="combine-error" role="alert">{errorMessage}</div>}
        <div className="combine-submit">
          <button className="primary-button" disabled={!canAnalyze || mutation.isPending}>
            <Activity size={15} />{mutation.isPending ? 'Analisando arquivos...' : 'Validar e analisar cobertura por SKU'}
          </button>
        </div>
      </form>
      {result && (
        <div className="combine-result" role="status">
          <div className="combine-result-heading">
            <div>
              <h4>{result.status === 'validated' ? 'Prévia por SKU validada' : 'Arquivos precisam de correção'}</h4>
              <p>
                {result.currency_code ?? currencyCode} · período {result.period?.from ?? '—'} a {result.period?.to ?? '—'}
                {' · '}vendas: {result.lineage?.sales_file_name ?? sales.file?.name ?? 'arquivo local'}
                {' · '}custos: {result.lineage?.costs_file_name ?? costs.file?.name ?? 'arquivo local'}
                {' · '}somente leitura
              </p>
            </div>
            {result.cost_coverage_status && <strong>Cobertura COGS: {result.cost_coverage_status}</strong>}
          </div>
          {result.metrics && (
            <div className="combine-reconciliation sku-cost-metrics">
              <span>{result.metrics.line_count.toLocaleString('pt-BR')} linhas · {result.metrics.order_count.toLocaleString('pt-BR')} pedidos</span>
              <span>Valor bruto das linhas: {result.metrics.gross_line_amount ? exactMoney(result.metrics.gross_line_amount) : '—'}</span>
              <span>COGS em linhas mapeadas: {result.metrics.cogs_amount_on_costed_lines ? exactMoney(result.metrics.cogs_amount_on_costed_lines) : '—'}</span>
              <span>Valor − COGS (parcial): {result.metrics.line_amount_after_cogs_on_costed_lines ? exactMoney(result.metrics.line_amount_after_cogs_on_costed_lines) : '—'}</span>
              <span>Linhas sem SKU: {result.metrics.unmatched_sku_rows}</span>
              <span>Sem custo vigente: {result.metrics.missing_effective_cost_rows}</span>
            </div>
          )}
          {result.decision_highlights?.map((highlight) => (
            <article className={`decision-highlight ${highlight.severity}`} key={highlight.title}>
              <span>{highlight.severity === 'limitation' ? 'Limite' : highlight.severity === 'attention' ? 'Atenção' : 'Achado'}</span>
              <strong>{highlight.title}</strong>
              <p>{highlight.observation}</p>
              <small>{highlight.decision_support}</small>
            </article>
          ))}
          {result.top_skus && result.top_skus.length > 0 && (
            <div className="table-wrap import-result-table">
              <table>
                <thead><tr><th>SKU exato</th><th>Pedidos</th><th>Unidades</th><th>Valor bruto</th><th>Linhas com custo</th><th>COGS</th><th>Valor − COGS</th></tr></thead>
                <tbody>{result.top_skus.slice(0, 20).map((row, index) => (
                  <tr key={`${row.sku ?? 'sem-sku'}-${index}`}>
                    <td>{row.sku ?? 'Sem SKU'}</td>
                    <td>{row.order_count}</td>
                    <td>{row.quantity ? exactDecimal(row.quantity, 2) : '—'}</td>
                    <td>{row.gross_line_amount ? exactMoney(row.gross_line_amount) : '—'}</td>
                    <td>{row.costed_line_count}/{row.line_count}</td>
                    <td>{row.cogs_amount ? exactMoney(row.cogs_amount) : '—'}</td>
                    <td>{row.line_amount_after_cogs ? exactMoney(row.line_amount_after_cogs) : '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {result.errors?.map((rowError, index) => (
            <div className="import-warning" key={`${rowError.row_number}-${index}`}>
              Linha {rowError.row_number}{rowError.field ? ` · ${rowError.field}` : ''}: {rowError.message}
            </div>
          ))}
          {result.errors_truncated && <div className="import-warning">Exibindo os primeiros 200 erros.</div>}
          {result.warnings.map((warning) => <div className="import-warning" key={warning}>{warning}</div>)}
          <div className="not-persisted-notice">Prévia limitada aos 20 SKUs de maior valor bruto; o pacote completo ainda não é salvo nem publicado. Os arquivos originais permanecem inalterados.</div>
        </div>
      )}
    </section>
  )
}

function AnalysisModal({
  item,
  close,
  submit,
  loading,
}: {
  item: Analysis | null
  close: () => void
  submit: (payload: Record<string, unknown>) => void
  loading: boolean
}) {
  const [form, setForm] = useState<Record<string, string | number>>(
    item
      ? {
          title: item.title,
          listing_type: item.listing_type,
          sale_price: item.sale_price,
          cogs: item.cogs,
          packaging_cost: item.packaging_cost,
          platform_fee_percent: item.platform_fee_percent,
          tax_rate_percent: item.tax_rate_percent,
          organic_units: item.organic_units,
          organic_revenue: item.organic_revenue,
          organic_clicks: item.organic_clicks,
          ads_units: item.ads_units,
          current_spend: item.current_spend,
          current_revenue: item.current_revenue,
          ads_clicks: item.ads_clicks,
          target_acos_percent: 12,
          suggested_budget: 0,
          lost_impression_share_budget: item.lost_impression_share_budget,
          lost_impression_share_rank: item.lost_impression_share_rank,
          analyst_notes: item.analyst_notes,
          status: 'approved',
        }
      : {
          title: 'Nova análise',
          listing_type: 'premium',
          sale_price: 199.9,
          cogs: 105,
          packaging_cost: 3,
          platform_fee_percent: 16,
          tax_rate_percent: 6,
          organic_units: 0,
          organic_revenue: 0,
          organic_clicks: 0,
          ads_units: 0,
          current_spend: 0,
          current_revenue: 0,
          ads_clicks: 0,
          target_acos_percent: 12,
          suggested_budget: 0,
          lost_impression_share_budget: 0,
          lost_impression_share_rank: 0,
          analyst_notes: '',
          status: 'approved',
        },
  )

  const setValue = (key: string, value: string) => {
    setForm((current) => ({ ...current, [key]: ['title', 'listing_type', 'analyst_notes', 'status'].includes(key) ? value : Number(value) }))
  }

  const groups: Array<[string, Array<[string, string, string]>]> = [
    ['Identificação', [['title', 'Título da análise', 'text'], ['listing_type', 'Modalidade', 'select'], ['sale_price', 'Preço de venda', 'number']]],
    ['Custos e encargos', [['cogs', 'COGS unitário', 'number'], ['packaging_cost', 'Embalagem', 'number'], ['platform_fee_percent', 'Tarifa ML', 'number'], ['tax_rate_percent', 'Imposto', 'number']]],
    ['Canal orgânico', [['organic_revenue', 'Receita orgânica', 'number'], ['organic_units', 'Unidades orgânicas', 'number'], ['organic_clicks', 'Cliques orgânicos', 'number']]],
    ['Publicidade', [['current_revenue', 'Receita Ads', 'number'], ['current_spend', 'Gasto Ads', 'number'], ['ads_units', 'Unidades Ads', 'number'], ['ads_clicks', 'Cliques Ads', 'number']]],
  ]

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="analysis-modal-title">
        <div className="modal-header"><div><span>NOVA ANÁLISE</span><h2 id="analysis-modal-title">{item ? 'Editar anúncio / SKU' : 'Cadastrar anúncio / SKU'}</h2></div><button onClick={close}>×</button></div>
        <div className="modal-body">
          {groups.map(([title, fields]) => (
            <section className="form-section" key={title}>
              <h3>{title}</h3>
              <div className="form-grid">
                {fields.map(([key, label, type]) => (
                  <label key={key}><span>{label}</span>
                    {type === 'select' ? (
                      <select value={String(form[key])} onChange={(event) => setValue(key, event.target.value)}><option value="premium">Premium</option><option value="classico">Clássico</option></select>
                    ) : (
                      <input type={type} value={String(form[key] ?? '')} onChange={(event) => setValue(key, event.target.value)} />
                    )}
                  </label>
                ))}
              </div>
            </section>
          ))}
          <section className="form-section"><h3>Notas do analista</h3><textarea value={String(form.analyst_notes)} onChange={(event) => setValue('analyst_notes', event.target.value)} /></section>
        </div>
        <div className="modal-footer"><button className="secondary-button" onClick={close}>Cancelar</button><button className="primary-button" disabled={loading} onClick={() => submit(form)}>{loading ? 'Processando...' : 'Salvar & recalcular'}</button></div>
      </div>
    </div>
  )
}

export default App
