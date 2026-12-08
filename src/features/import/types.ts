import { type DecisionHighlight } from '../overview/types'

export type ImportProfile = {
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

export type JoinSource = {
  file: File | null
  profile: ImportProfile | null
  sheetName: string
  tableName: string
  key: string
  numberFormat: 'pt-BR' | 'en-US'
  headerConfirmed: boolean
}

export type CombinePreview = {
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

export type SkuCostPreview = {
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

export type ImportedSummary = {
  status: string
  records: number
  data_origin?: string
  period?: { from: string | null; to: string | null }
  metrics: Record<string, string | number | Array<{ status: string; rows: number }> | null>
  unavailable_components?: string[]
  note?: string
}

export type DeviationReport = {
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

export type MappingField = {
  key: string
  label: string
  required?: boolean
}

export type ImportResult = {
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
