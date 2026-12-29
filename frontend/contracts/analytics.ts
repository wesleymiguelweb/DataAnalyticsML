/**
 * Contrato comum de resposta para cards, gráficos, tabelas, alertas,
 * consultas MCP e exportações. Valores numéricos chegam como strings decimais;
 * o cliente não recalcula métricas financeiras.
 */

export type DecimalString = string;

export type MetricStatus =
  | "complete_actual"
  | "partial_actual"
  | "manual_completed"
  | "estimated"
  | "unavailable";

export type ValueOrigin = "api" | "imported" | "manual" | "derived" | "estimated";
export type FreshnessStatus = "fresh" | "stale" | "unknown";
export type AnalysisType = "descriptive" | "exploratory" | "diagnostic" | "predictive";

export type MetricUnit =
  | "currency"
  | "currency_per_click"
  | "currency_per_order"
  | "percent"
  | "multiple"
  | "count"
  | "days"
  | "ratio";

export interface AdsTrendPoint {
  label: string;
  period_start: string;
  period_end: string;
  data_from: string;
  data_to: string;
  days_with_data: number;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  attributed_units: number | null;
  direct_attributed_units: number | null;
  indirect_attributed_units: number | null;
  direct_attributed_revenue: DecimalString | null;
  indirect_attributed_revenue: DecimalString | null;
  /** Receita que a origem não separou entre direta e indireta; com o total, fecha a conta. */
  unallocated_attributed_revenue: DecimalString | null;
  revenue_split_status: "complete" | "partial" | "unavailable";
  acos_percent: DecimalString | null;
  roas_multiple: DecimalString | null;
  ctr_percent: DecimalString | null;
  conversion_percent: DecimalString | null;
}

export interface ConversionFunnelPayload {
  status: string;
  coverage_status: string;
  workspace_id: string;
  profile_id: string;
  period: { from: string | null; to: string | null };
  available_period: { from: string | null; to: string | null };
  ads_source_period: { from: string | null; to: string | null };
  sales_source_period: { from: string | null; to: string | null };
  currency_code: string | null;
  mixed_currency: boolean;
  data_as_of: string | null;
  ads_source: string;
  ads_metric_grain: string | null;
  ads_time_series: { weekly: AdsTrendPoint[]; monthly: AdsTrendPoint[] };
  paid: {
    impressions: number | null;
    clicks: number | null;
    attributed_orders: number | null;
    attributed_units: number | null;
    direct_attributed_units: number | null;
    indirect_attributed_units: number | null;
    attributed_revenue: DecimalString | null;
    direct_attributed_revenue: DecimalString | null;
    indirect_attributed_revenue: DecimalString | null;
    /** Receita que o relatório não separou entre direta e indireta. Nunca vira zero silencioso. */
    unallocated_attributed_revenue: DecimalString | null;
    revenue_split_status: "complete" | "partial" | "unavailable";
    spend: DecimalString | null;
    ctr_percent: DecimalString | null;
    conversion_percent: DecimalString | null;
    orders_per_impression_percent: DecimalString | null;
    cpc: DecimalString | null;
    acos_percent: DecimalString | null;
    roas_multiple: DecimalString | null;
    average_order_value: DecimalString | null;
    rows: number;
    currency_code: string | null;
    mixed_currency: boolean;
    currency_coverage_complete: boolean;
  };
  published: {
    orders: number | null;
    recognized_orders: number | null;
    cancelled_orders: number | null;
    returned_orders: number | null;
    /** Pedidos com ao menos um item reconhecido (denominador do ticket médio, igual à DRE por pedido). */
    revenue_orders?: number | null;
    /** Pedidos contados como cancelado/devolvido que também têm item reconhecido. */
    mixed_status_orders?: number | null;
    /** Receita dos itens reconhecidos desses pedidos mistos; já está dentro de `net_revenue`. */
    mixed_status_revenue?: DecimalString | null;
    net_revenue: DecimalString | null;
    average_order_value: DecimalString | null;
    currency_code: string | null;
    mixed_currency: boolean;
    currency_coverage_complete: boolean;
  };
  reconciliation: {
    attributed_orders: number | null;
    recognized_orders: number | null;
    unattributed_orders: number | null;
    attributed_share_percent: DecimalString | null;
    consistent: boolean | null;
    note: string;
  };
  rate_intervals: {
    method: string;
    ctr: { low_percent: DecimalString | null; high_percent: DecimalString | null } | null;
    conversion: { low_percent: DecimalString | null; high_percent: DecimalString | null } | null;
    note: string;
  };
  stages: Array<{
    key: string;
    label: string;
    value: number | string | null;
    unit: string;
    available: boolean;
    conversion_from_previous_percent: DecimalString | null;
    drop_off_percent: DecimalString | null;
    reading: string;
    action: string;
  }>;
  decision_highlights: Array<{
    severity: string;
    title: string;
    observation: string;
    decision_support: string;
  }>;
  unavailable_components: string[];
  warnings: string[];
}

export interface AnalyticsQueryContext {
  workspace_id: string;
  profile_ids: string[];
  source_ids?: string[];
  date_from: string;
  date_to_exclusive: string;
  timezone: string;
  currency_code: string;
  grain: string;
  dimensions: string[];
  filters: Record<string, unknown>;
  metric_catalog_version: string;
}

export interface MetricValue {
  metric_id: string;
  value: DecimalString | null;
  unit: MetricUnit;
  currency_code?: string | null;
  status: MetricStatus;
  formula_version: string;
  grain: string;
  value_origins?: ValueOrigin[];
  freshness_status?: FreshnessStatus;
  data_as_of: string | null;
  calculated_at: string;
  coverage: {
    numerator_rows?: number | null;
    denominator_rows?: number | null;
    expected_rows?: number | null;
    observed_rows?: number | null;
    is_complete: boolean;
    missing_components?: string[];
    notes: string[];
  };
  lineage: {
    source_fact_ids: string[];
    transform_ids: string[];
    source_ids?: string[];
    import_batch_ids?: string[];
    manual_entry_ids?: string[];
    allocation_method?: string | null;
    is_estimated: boolean;
  };
  warnings: string[];
}

export interface AnalyticsResponse<Row extends Record<string, unknown>> {
  query_fingerprint: string;
  metric_catalog_version: string;
  requested_context: AnalyticsQueryContext;
  effective_context: AnalyticsQueryContext;
  generated_at: string;
  data_as_of: string | null;
  calculated_at: string;
  status: "ok" | "partial" | "unavailable";
  coverage: {
    is_complete: boolean;
    datasets: string[];
    missing_components: string[];
  };
  metrics: MetricValue[];
  rows: Row[];
  total_rows: number;
  page: number;
  page_size: number;
  warnings: string[];
}

/**
 * Um componente visual deve receber MetricValue já calculado pelo servidor.
 * `value === null` ou status `unavailable` não pode ser convertido em zero.
 */
export function isMetricAvailable(metric: MetricValue): boolean {
  return metric.value !== null && metric.status !== "unavailable";
}


export interface AnalysisRunSummary {
  analysis_run_id: string;
  analysis_type: AnalysisType;
  status: "queued" | "running" | "complete" | "partial" | "failed" | "unavailable";
  query_fingerprint: string;
  metric_catalog_version: string;
  analysis_catalog_version: string;
  title: string;
  period: { from: string; to_exclusive: string };
  grain: string;
  timezone: string;
  currency_code: string | null;
  sample_size: number | null;
  coverage_status: MetricStatus;
  coverage: {
    is_complete: boolean;
    included_rows: number;
    excluded_rows: number;
    missing_components: string[];
    source_origins: ValueOrigin[];
  };
  quality: {
    passed: boolean;
    warnings: string[];
    reconciliation_status: "passed" | "warning" | "failed" | "not_applicable";
  };
  lineage: {
    source_ids: string[];
    import_batch_ids: string[];
    pipeline_run_ids: string[];
    manual_entry_ids: string[];
  };
  methodology: Record<string, unknown>;
  data_as_of: string | null;
  calculated_at: string | null;
  warnings: string[];
}

export interface PeriodDrePayload {
  status: string;
  coverage_status: string;
  workspace_id: string;
  profile_id: string;
  granularity: "month" | "quarter" | "year";
  currency_code: string;
  tax_regime: string;
  effective_tax_rate_percent: DecimalString | null;
  fixed_cost_monthly: DecimalString | null;
  period: { from: string | null; to: string | null };
  kpis: {
    faturamento_acumulado: DecimalString | null;
    margem_contribuicao: DecimalString | null;
    margem_contribuicao_percent: DecimalString | null;
    custo_fixo_acumulado: DecimalString | null;
    lucro_liquido: DecimalString | null;
    lucro_liquido_percent: DecimalString | null;
    comparacao: {
      faturamento_percent?: DecimalString | null;
      lucro_percent?: DecimalString | null;
      margem_contribuicao_points?: DecimalString | null;
    };
    periodo_comparado: string | null;
    /** Último e penúltimo período cobertos inteiros pelas vendas: só então há variação. */
    comparacao_disponivel?: boolean;
  };
  /** Primeira e última data de venda recebidas. */
  data_coverage?: { from: string | null; to: string | null };
  series: Array<{
    key: string;
    label: string;
    period_start: string;
    period_end: string;
    /** Vendas não cobrem o período inteiro (dias fora dos lotes ou planilha reprovada na conferência com o ML). */
    incomplete?: boolean;
    data_from?: string | null;
    data_to?: string | null;
    faturamento: DecimalString | null;
    margem_contribuicao: DecimalString | null;
    margem_contribuicao_percent: DecimalString | null;
    cogs: DecimalString | null;
    tarifas: DecimalString | null;
    frete: DecimalString | null;
    /** Bônus do ML menos reembolsos parciais e descontos não detalhados. */
    ajustes_ml?: DecimalString | null;
    imposto_empresa: DecimalString | null;
    /** Taxas e custos em R$ por venda criados pela pessoa em Custos e impacto. */
    outros_custos?: DecimalString | null;
    contribuicao_antes_ads: DecimalString | null;
    gasto_ads: DecimalString | null;
    custo_fixo: DecimalString | null;
    lucro_liquido: DecimalString | null;
    lucro_liquido_percent: DecimalString | null;
    coverage_status: string;
    order_lines: number | null;
    deltas: {
      faturamento_percent?: DecimalString | null;
      lucro_percent?: DecimalString | null;
      margem_contribuicao_points?: DecimalString | null;
    };
    acumulado: {
      faturamento: DecimalString | null;
      lucro_liquido: DecimalString | null;
      custo_fixo: DecimalString | null;
    };
  }>;
  unavailable_components: string[];
  warnings: string[];
}

/** Cockpit de Product Ads — payload já agregado no servidor. */
export interface CockpitSeriesRow {
  key: string;
  label: string;
  period_start: string;
  period_end: string;
  impressions: number | null;
  clicks: number | null;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  attributed_orders: number | null;
  direct_orders: number | null;
  indirect_orders: number | null;
  recognized_orders: number;
  published_sales_revenue?: DecimalString | null;
  ctr_percent: DecimalString | null;
  cvr_percent: DecimalString | null;
  cpc: DecimalString | null;
  acos_percent: DecimalString | null;
  roas: DecimalString | null;
  tacos_percent: DecimalString | null;
  account_revenue: DecimalString | null;
  account_revenue_origin: "manual_approved" | null;
  organic_revenue: DecimalString | null;
  organic_share_percent: DecimalString | null;
  currency: string | null;
  deltas: {
    attributed_revenue_percent?: DecimalString | null;
    spend_percent?: DecimalString | null;
    acos_points?: DecimalString | null;
    tacos_points?: DecimalString | null;
    organic_revenue_percent?: DecimalString | null;
  };
}

export interface CockpitComparisonRow {
  metric_id: string;
  label: string;
  unit: "currency" | "percent" | "count" | "multiple";
  direction: "growth" | "cost" | "volume";
  delta_unit: "percent" | "points";
  previous: DecimalString | null;
  current: DecimalString | null;
  delta: DecimalString | null;
  status: string;
}

export interface CockpitPeriodComparison {
  status: string;
  basis: "week" | "month";
  current: {
    key: string;
    label: string;
    period_start: string;
    period_end: string;
  } | null;
  previous: {
    key: string;
    label: string;
    period_start: string;
    period_end: string;
  } | null;
  currency_code: string | null;
  rows: CockpitComparisonRow[];
  unavailable_components: string[];
  note: string;
}

export interface CockpitAdRow {
  ad_id: string;
  listing_title: string | null;
  ad_group_id: string | null;
  impressions: number | null;
  clicks: number | null;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  attributed_orders: number | null;
  acos_percent: DecimalString | null;
  roas: DecimalString | null;
  break_even_acos_percent: DecimalString | null;
  contribution_after_ads: DecimalString | null;
  recognized_revenue: DecimalString | null;
  conversion_percent: DecimalString | null;
  ads_dependency_percent: DecimalString | null;
  status: string;
  has_listing_match: boolean;
  decision: { action: string; label: string; reason: string };
}

export interface CockpitPayload {
  status: string;
  coverage_status: string;
  workspace_id: string;
  profile_id: string;
  granularity: "week" | "month";
  period: { from: string | null; to: string | null };
  currency_code: string | null;
  data_as_of: string | null;
  calculated_at: string | null;
  ads_source: string;
  sales_source: string;
  account_revenue_source: "manual_approved" | null;
  kpis: Record<string, string | number | null>;
  series: CockpitSeriesRow[];
  period_comparison: CockpitPeriodComparison;
  revenue_split: {
    status: string;
    paid_revenue: DecimalString | null;
    organic_revenue: DecimalString | null;
    paid_share_percent: DecimalString | null;
    organic_share_percent: DecimalString | null;
    basis: string | null;
    note: string;
  };
  health: {
    score: DecimalString | null;
    label: string;
    status: string;
    dimensions: Array<{
      key: string;
      label: string;
      status: string;
      value: DecimalString | null;
      unit: string;
      reason: string | null;
    }>;
    unavailable_components: string[];
    note: string;
  };
  profit: {
    status: string;
    label: string;
    last: DecimalString | null;
    cumulative: DecimalString | null;
    series: Array<{ label: string; lucro_liquido: DecimalString | null }>;
    unavailable_components: string[];
    note: string;
  };
  highlights: Array<{
    severity: string;
    title: string;
    observation: string;
    decision_support: string;
  }>;
  funnel: ConversionFunnelPayload;
  campaign_tree: {
    campaign_count: number;
    ad_count: number;
    campaigns: Array<{
      campaign_id: string;
      campaign_name: string | null;
      ad_group_count: number;
      ad_count: number;
      totals: {
        spend: DecimalString | null;
        attributed_revenue: DecimalString | null;
        acos_percent: DecimalString | null;
        roas: DecimalString | null;
      };
      ad_groups: Array<{
        ad_group_id: string | null;
        ad_group_name: string | null;
        totals: {
          spend: DecimalString | null;
          attributed_revenue: DecimalString | null;
          acos_percent: DecimalString | null;
          roas: DecimalString | null;
        };
        ads: CockpitAdRow[];
      }>;
    }>;
    ungrouped_ads: CockpitAdRow[];
    allocation_recommendations: Array<{
      ad_id: string;
      campaign_id: string | null;
      action: string;
      label: string;
      reason: string;
      suggested_shift: DecimalString | null;
    }>;
  };
  unavailable_components: string[];
  warnings: string[];
}

/** Leitura de indicadores no formato da série semanal de referência. */
export interface IndicatorWeekValue {
  label: string;
  unit: "currency" | "percent" | "count" | "multiple";
  direction: "growth" | "cost" | "volume";
  value: string | number | null;
  change: DecimalString | null;
  change_unit: "percent" | "points";
  status: string;
}

export interface IndicatorWeek {
  key: string;
  label: string;
  period_start: string;
  period_end: string;
  note: string;
  values: Record<string, IndicatorWeekValue>;
}

export interface IndicatorGoal {
  metric_id: string;
  label: string;
  actual: DecimalString | null;
  target: DecimalString | null;
  source: string | null;
  verdict: string;
  status: string;
}

export interface IndicatorReference {
  metric_id: string;
  label: string;
  value: DecimalString | null;
  source: string | null;
  status: string;
  note: string;
}

export interface IndicatorEntityGoal {
  metric_id: string;
  label: string;
  unit: "percent" | "multiple";
  actual: DecimalString | null;
  target: DecimalString | null;
  source: string | null;
  verdict: string;
  status: string;
}

export interface IndicatorCampaignGoals {
  entity_id: string | null;
  label: string | null;
  goals: IndicatorEntityGoal[];
}

export interface IndicatorAdDetail {
  ad_id: string | null;
  listing_title: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  ad_group_id: string | null;
  ad_group_name: string | null;
  metrics: Record<string, string | number | null>;
  status: string;
  has_listing_match: boolean;
  decision: { action: string; label: string; reason: string };
  goals: IndicatorEntityGoal[];
}

export interface IndicatorCampaignAd {
  ad_id: string | null;
  listing_title: string | null;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  attributed_orders: DecimalString | null;
  acos_percent: DecimalString | null;
  roas: DecimalString | null;
  cvr_percent: DecimalString | null;
  contribution_after_ads: DecimalString | null;
  spend_share_percent: DecimalString | null;
  revenue_share_percent: DecimalString | null;
  contribution_share_percent: DecimalString | null;
}

export interface IndicatorCampaignWeek {
  key: string;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  attributed_orders: DecimalString | null;
  acos_percent: DecimalString | null;
}

export interface IndicatorCampaign {
  campaign_id: string | null;
  campaign_name: string | null;
  ad_count: number;
  totals: {
    spend: DecimalString | null;
    attributed_revenue: DecimalString | null;
    attributed_orders: DecimalString | null;
    acos_percent: DecimalString | null;
    roas: DecimalString | null;
    contribution_after_ads: DecimalString | null;
    coverage_status: string;
    unavailable_components: string[];
  };
  ads: IndicatorCampaignAd[];
  weekly: IndicatorCampaignWeek[];
  concentration: {
    top_ad_revenue_share_percent: DecimalString | null;
    hhi: DecimalString | null;
    status: string;
  };
}

export interface IndicatorInsight {
  id: string;
  type: string;
  scope: string;
  entity_id: string | null;
  title: string;
  evidence: string;
  suggestion: string;
  confidence: string;
  status: string;
}

export interface IndicatorFinancialDistribution {
  status: string;
  revenue_base: DecimalString | null;
  cost_total: DecimalString | null;
  components: Array<{
    id: string;
    label: string;
    value: DecimalString | null;
    share_of_revenue_percent: DecimalString | null;
    status: string;
  }>;
  by_campaign: Array<{
    campaign_id: string | null;
    label: string | null;
    spend: DecimalString | null;
    attributed_revenue: DecimalString | null;
    share_of_ads_spend_percent: DecimalString | null;
    share_of_ads_revenue_percent: DecimalString | null;
  }>;
  unavailable_components: string[];
  note: string;
}

export interface IndicatorReviewPayload {
  status: string;
  workspace_id: string;
  profile_id: string;
  currency_code: string | null;
  data_as_of: string | null;
  calculated_at: string | null;
  period: { from: string | null; to: string | null };
  weeks: number;
  weekly_history: IndicatorWeek[];
  goals: IndicatorGoal[];
  campaign_goals: IndicatorCampaignGoals[];
  ad_details: IndicatorAdDetail[];
  campaign_analysis: {
    status: string;
    campaigns: IndicatorCampaign[];
    insights: IndicatorInsight[];
    note: string;
  };
  financial_distribution: IndicatorFinancialDistribution;
  references: IndicatorReference[];
  store_view: {
    ads: {
      attributed_revenue: DecimalString | null;
      spend: DecimalString | null;
      contribution: DecimalString | null;
      contribution_margin_percent: DecimalString | null;
      status: string;
      note: string;
    };
    store: {
      revenue: DecimalString | null;
      contribution_margin_before_ads_percent: DecimalString | null;
      fixed_cost: DecimalString | null;
      operational_result: DecimalString | null;
      operational_margin_percent: DecimalString | null;
      status: string;
      note: string;
    };
    organic_revenue: DecimalString | null;
    organic_share_percent: DecimalString | null;
    account_revenue_source: string | null;
  };
  ad_highlights: {
    best: Array<{
      ad_id: string | null;
      listing_title: string | null;
      contribution_after_ads: DecimalString | null;
      acos_percent: DecimalString | null;
      cvr_percent: DecimalString | null;
      decision: string;
    }>;
    no_direct_return: Array<{
      ad_id: string | null;
      listing_title: string | null;
      campaign_id: string | null;
      status: string;
    }>;
    note: string;
  };
  warnings: string[];
}

/** Leitura financeira de cinco blocos da tela inicial (calculada no backend). */
export interface FinancialOverviewCard {
  id: string;
  label: string;
  value: DecimalString | null;
  unit: "currency" | "percent" | "count" | "ratio";
  status: string;
  formula: string;
  source: string;
  note: string;
  missing: string[];
  steps?: Array<{ id: string; label: string; value: string | number | null; unit: string }>;
  conversion_percent?: DecimalString | null;
  ctr_percent?: DecimalString | null;
  components?: Array<{ id: string; label: string; value: DecimalString | null; status: string }>;
  revenue_base?: DecimalString | null;
  cost_total?: DecimalString | null;
  basis?: string | null;
}

export interface FinancialOverviewPayload {
  status: string;
  coverage_status: string;
  workspace_id: string;
  profile_id: string;
  period: {
    from: string | null;
    to: string | null;
    sales_from: string | null;
    sales_to: string | null;
  };
  currency_code: string | null;
  data_as_of: string | null;
  calculated_at: string | null;
  ads_source: string | null;
  sales_source: string | null;
  account_revenue_source: string | null;
  cards: FinancialOverviewCard[];
  unavailable_components: string[];
  warnings: string[];
  simple?: FinancialSimpleSummary;
}

export interface FinancialSimpleSummary {
  gross_revenue: DecimalString | null;
  margin_before_ads: DecimalString | null;
  margin_after_ads: DecimalString | null;
  margin_before_ads_missing: string[];
  margin_after_ads_missing: string[];
}

/** Mesa de decisão do administrador (calculada no backend). */
export type AdminSeverity = "critical" | "high" | "medium" | "info";
export type AdminConfidence = "verified" | "estimated" | "unavailable";
export type AdminDecisionStatus = "open" | "done" | "ignored";

export interface AdminAction {
  label: string;
  view: string;
}

export interface AdminDecision {
  id: string;
  severity: AdminSeverity;
  severity_label: string;
  title: string;
  evidence: string;
  impact_amount: DecimalString | null;
  impact_basis: string | null;
  confidence: AdminConfidence;
  action: AdminAction;
  data_needed: string[];
  metric_ids: string[];
  status: AdminDecisionStatus;
  status_note: string | null;
  status_updated_at: string | null;
}

/** Diário semanal append-only de ajustes declarados pelo administrador. */
export interface WeeklyNote {
  id: number;
  workspace_id: string;
  profile_id: string;
  week_start: string;
  week_end: string;
  campaign: string | null;
  note: string;
  author: string;
  created_at: string;
}

export interface WeeklyNotesPayload {
  workspace_id: string;
  profile_id: string;
  week_start: string;
  week_end: string;
  notes: WeeklyNote[];
  count: number;
  generated_at: string;
  scope_note: string;
}

export interface AdminReadinessItem {
  id: string;
  label: string;
  status: string;
  coverage_percent: DecimalString | null;
  detail: string;
  missing_reason: string | null;
  source: string;
  revenue_exposed: DecimalString | null;
  action: AdminAction | null;
}

export interface AdminCostGap {
  sku: string | null;
  label: string;
  net_revenue: DecimalString | null;
  quantity: DecimalString | null;
  line_count: number;
  reason: string;
}

export interface AdminCostCoverage {
  status: string;
  coverage_percent: DecimalString | null;
  revenue_total: DecimalString | null;
  revenue_with_known_cost: DecimalString | null;
  revenue_without_known_cost: DecimalString | null;
  skus_total: number | null;
  skus_with_known_cost: number | null;
  skus_without_known_cost: number | null;
  gaps: AdminCostGap[];
  note: string;
  action: AdminAction;
}

export interface AdminFlowPeriod {
  key: string;
  label: string;
  period_start: string;
  period_end: string;
  inflow: DecimalString | null;
  cogs: DecimalString | null;
  fees: DecimalString | null;
  shipping: DecimalString | null;
  tax: DecimalString | null;
  /** Bônus e ajustes do Mercado Livre menos os outros custos por venda informados. */
  other_net?: DecimalString | null;
  outflow: DecimalString | null;
  contribution_before_ads: DecimalString | null;
  ads_spend: DecimalString | null;
  result_after_ads: DecimalString | null;
  orders_count: number;
  complete_orders: number;
  coverage_status: string;
  missing: string[];
}

export interface AdminOperationalFlow {
  status: string;
  periods: AdminFlowPeriod[];
  totals: {
    inflow: DecimalString | null;
    cogs: DecimalString | null;
    fees: DecimalString | null;
    shipping: DecimalString | null;
    tax: DecimalString | null;
    other_net?: DecimalString | null;
    outflow: DecimalString | null;
    contribution_before_ads: DecimalString | null;
    ads_spend: DecimalString | null;
    result_after_ads: DecimalString | null;
    orders_count: number | null;
  };
  missing: string[];
  note: string;
}

export interface AdminCashUnlock {
  field: string;
  label: string;
  why: string;
}

export interface AdminCash {
  status: string;
  reason_code: string;
  reason: string;
  what_unlocks: AdminCashUnlock[];
  note: string;
}

export interface AdminMedia {
  status: string;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  acos_percent: DecimalString | null;
  break_even_acos_percent: DecimalString | null;
  above_break_even: boolean | null;
  note: string;
}

export interface AdminBottomLine {
  status: string;
  gross_revenue: DecimalString | null;
  net_revenue: DecimalString | null;
  known_costs: DecimalString | null;
  contribution_before_ads: DecimalString | null;
  ads_spend: DecimalString | null;
  result_after_ads: DecimalString | null;
  currency_code: string | null;
  missing: string[];
  formula: string;
  note: string;
}

export interface AdminOverviewPayload {
  status: string;
  workspace_id: string;
  profile_id: string;
  period: { from: string | null; to: string | null };
  currency_code: string | null;
  data_as_of: string | null;
  calculated_at: string;
  sales_source: string | null;
  ads_source: string | null;
  headline: { status: string; title: string; detail: string };
  decision_count: {
    critical: number;
    high: number;
    medium: number;
    info: number;
    open_total: number;
    done: number;
    ignored: number;
    total: number;
  };
  decisions: AdminDecision[];
  bottom_line: AdminBottomLine;
  media: AdminMedia;
  cost_coverage: AdminCostCoverage;
  cash: AdminCash;
  operational_flow: AdminOperationalFlow;
  data_readiness: AdminReadinessItem[];
  warnings: string[];
}

export type ForecastMetric = 'units_sold' | 'net_revenue' | 'ads_spend';

export interface ForecastHistoryPoint {
  date: string;
  value: DecimalString;
  observed: boolean;
}

export interface ForecastPoint {
  date: string;
  value: DecimalString;
  lower: DecimalString;
  upper: DecimalString;
}

export interface ForecastBacktestRow {
  model: string;
  label: string;
  mae: DecimalString | null;
  rmse: DecimalString | null;
  mape_percent: DecimalString | null;
  skill: DecimalString | null;
  n_test: number | null;
}

export interface ForecastCoverage {
  observed_days: number;
  calendar_days: number;
  density: DecimalString | null;
  missing_days: number;
  incomplete_rows: number;
  excluded_rows?: number;
  is_complete: boolean;
}

export interface ForecastModel {
  id: string;
  label: string;
  mae: DecimalString | null;
  mape_percent: DecimalString | null;
  skill: DecimalString | null;
  beats_naive: boolean;
  n_obs: number;
  min_train: number;
  horizon: number;
}

export interface ForecastPayload {
  status: 'ok' | 'insufficient_history';
  reason: string | null;
  metric_id: ForecastMetric;
  label: string;
  unit: 'count' | 'currency';
  currency_code: string | null;
  grain: 'day';
  ads_grain: string | null;
  scope: {
    workspace_id: string;
    profile_id: string;
    sku: string | null;
  };
  period: { from: string | null; to: string | null } | null;
  data_as_of: string | null;
  last_observation_date: string | null;
  calculated_at: string;
  coverage: ForecastCoverage;
  history: ForecastHistoryPoint[];
  forecast: ForecastPoint[];
  model: ForecastModel | null;
  backtest: ForecastBacktestRow[];
  skill: DecimalString | null;
  beats_naive: boolean;
  interval_level: number | null;
  assumptions: string[];
  warnings: string[];
  fingerprint: string;
  methodology: {
    method: string;
    min_points?: number;
    min_density?: number;
    source?: string;
  };
  analysis_id: string;
  analysis_type: 'predictive';
  template_id: string;
  query_fingerprint: string;
  workspace_id: string;
}

// ---- Evolução da conta: GET /api/v1/analytics/account-trend (schema Zod: accountTrendSchema) ----
export type AccountTrendBound = "lower" | "upper" | null;

export interface AccountTrendChange {
  base: DecimalString | null;
  target: DecimalString | null;
  diff: DecimalString | null;
  pct: DecimalString | null;
  bound: AccountTrendBound;
}

export interface AccountTrendAds {
  status: "complete" | "incomplete" | "crosses_month";
  days_covered: number | null;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  acos: DecimalString | null;
  /** Gasto de Ads ÷ vendas brutas do relatório da conta (não é o TACOS sobre receita líquida). */
  tacos_gross: DecimalString | null;
  ads_share_pct: DecimalString | null;
  /** "upper": vendas brutas do mês incompletas, o valor é o máximo. */
  bound: "upper" | null;
  note: string | null;
  orders?: number | null;
  cost_per_order?: DecimalString | null;
  new_buyers?: number | null;
  /** Gasto em Ads ÷ todos os compradores novos: piso, não o CAC dos anúncios. */
  cost_per_new_buyer?: DecimalString | null;
}

export interface AccountTrendMonth {
  month: string;
  label: string;
  source: "mes" | "dia" | "negocio";
  status: "complete" | "partial";
  partial_reason: string | null;
  days_in_month: number;
  days_covered: number;
  visits_unique: DecimalString | null;
  visits_total: DecimalString | null;
  sales_count: DecimalString | null;
  buyers: DecimalString | null;
  units: DecimalString | null;
  gross: DecimalString | null;
  conversion_pct: DecimalString | null;
  /** Intervalo de confiança de 95% (Wilson) da conversão, em pontos percentuais; nulo em mês incompleto. */
  conversion_ci_low_pct: DecimalString | null;
  conversion_ci_high_pct: DecimalString | null;
  ticket: DecimalString | null;
  units_per_sale: DecimalString | null;
  price_per_unit: DecimalString | null;
  intent_pct: DecimalString | null;
  intent_per_buyer: DecimalString | null;
  intent_status: "ok" | "below_buyers" | "series_break" | "unavailable";
  ads: AccountTrendAds | null;
  index: Record<"visits" | "conversion" | "ticket" | "price_per_unit" | "gross", DecimalString | null> | null;
}

export type AccountTrendFactorId = "visits" | "conversion" | "units_per_sale" | "price_per_unit" | "ticket";

export interface AccountTrendDecomposition {
  status: "ok" | "unavailable";
  reason?: string;
  method?: string;
  /** "dia": um dos meses está em aberto e os valores são a média por dia. */
  basis?: "mes" | "dia";
  base_gross?: DecimalString;
  target_gross?: DecimalString;
  change?: DecimalString;
  rounding?: DecimalString;
  factors?: Array<{ id: AccountTrendFactorId; label: string; effect: DecimalString; change_pct: DecimalString | null }>;
  steps?: Array<{ id: string; label: string; kind: "total" | "up" | "down"; value: DecimalString; start: DecimalString; end: DecimalString }>;
}

export interface AccountTrendComparison {
  base: string;
  target: string;
  base_label: string;
  target_label: string;
  status: "ok" | "partial" | "unavailable";
  bound: AccountTrendBound;
  reasons: string[];
  changes: {
    gross: AccountTrendChange;
    sales_count: AccountTrendChange;
    units: AccountTrendChange;
    visits_unique: AccountTrendChange;
    conversion_pct: AccountTrendChange | null;
    ticket: AccountTrendChange | null;
    price_per_unit: AccountTrendChange | null;
    units_per_sale: AccountTrendChange | null;
  } | null;
  decomposition: AccountTrendDecomposition;
}

export interface AccountTrendPayload {
  status: "ok" | "unavailable";
  reason?: string;
  currency?: string;
  calculated_at: string;
  data_as_of?: string;
  source?: { label: string; note: string };
  coverage?: { from: string; to: string; months: number; complete: number; partial: string[] };
  months: AccountTrendMonth[];
  totals?: {
    gross: DecimalString | null;
    sales_count: DecimalString | null;
    units: DecimalString | null;
    includes_partial: boolean;
    conversion_pct: DecimalString | null;
    ticket: DecimalString | null;
    complete_months: number;
  };
  comparison?: AccountTrendComparison | null;
  from_peak?: AccountTrendComparison | null;
  intent?: { break_from: string | null; below_buyers: string[] };
  insights?: Array<{ id: string; tone: "neutral" | "positive" | "negative" | "warning"; text: string }>;
  rules: Record<string, string>;
}

export type RoutineCadence = "day" | "week" | "30" | "60" | "90";
export type RoutineLaneId = "trafego" | "vendas" | "ads_semana" | "ads_anuncio" | "desempenho_anuncio" | "precos" | "conta_mes";

export interface RoutineCoverage {
  status: "complete" | "partial" | "none" | "not_applicable";
  days: number;
  days_covered: number;
  missing: Array<{ from: string; to: string }>;
}

export interface RoutineLane {
  id: RoutineLaneId;
  label: string;
  /** Explicação curta da fonte, vinda de metrics/glossary.yml. */
  description: string;
  grain: string;
  status: "complete" | "partial" | "none" | "not_applicable" | "stale";
  target: RoutineCoverage;
  baseline: RoutineCoverage | null;
  last_date: string | null;
  note: string | null;
  export: { menu: string; from: string; to: string } | null;
}

export interface RoutineReading {
  id: string;
  lane: string;
  label: string;
  /** O que a medida conta, vinda de metrics/glossary.yml. */
  description: string;
  /** Métrica do catálogo semântico; null quando a leitura não tem métrica catalogada. */
  metric_id: string | null;
  unit: "money" | "count" | "percent" | "multiple";
  better: "up" | "down" | null;
  value: DecimalString | null;
  baseline: DecimalString | null;
  change: { kind: "pct" | "pp"; value: DecimalString } | null;
  band: { min: DecimalString; max: DecimalString; mean: DecimalString; n: number } | null;
  status: "ok" | "outside_band" | "unavailable";
  reason: string | null;
}

export interface RoutinePayload {
  status: "ok" | "unavailable";
  cadence: RoutineCadence;
  cadence_label: string;
  align: "weeks" | "days" | null;
  anchor: string;
  today: string;
  window: { from: string; to: string; days: number };
  baseline: Array<{ from: string; to: string; days: number }>;
  window_note: string;
  lanes: RoutineLane[];
  readings: RoutineReading[];
  prices: {
    captured_on: string;
    age_days: number;
    rows: number;
    listings: number;
    with_channel_price: number;
    above_channel: number;
    median_gap_pct: DecimalString | null;
  } | null;
  checklist: Array<{ lane: string; label: string; status: string; menu: string; from: string; to: string }>;
  plan: Array<{
    cadence: string;
    when: string;
    question: string;
    exports: Array<{ lane: string; report: string; menu: string; period: string; description: string }>;
  }>;
  data_as_of: string | null;
  calculated_at: string;
  currency: string;
  latest_complete_day: string | null;
  rules: string[];
}
