import { z } from 'zod'

const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/, 'Decimal esperado como string')
const nullableDecimal = decimal.nullable()
const nullableText = z.string().nullable()

export const skuSignalSchema = z.enum([
  'profitable',
  'post_ads_deficit',
  'pre_ads_deficit',
  'break_even',
  'no_media',
])

export const skuContextSchema = z.object({
  workspace_ids: z.array(z.string()),
  profile_ids: z.array(z.string()),
  currency_code: nullableText,
  currency_codes: z.array(z.string()),
  period: z.object({
    from: nullableText,
    to: nullableText,
    status: z.enum(['declared', 'not_declared', 'partial', 'mixed']),
    label: z.string(),
  }),
  data_as_of: nullableText,
  calculated_at: z.string(),
  source: z.string(),
  persistence: z.string(),
  data_origin: z.string(),
  data_origins: z.array(z.string()),
  coverage_status: z.string(),
  metric_catalog_version: z.string(),
  grain: z.string(),
  formula_note: z.string(),
}).passthrough()

export const skuQualitySchema = z.object({
  status: z.string(),
  period_status: z.string(),
  records_without_sku: z.number().int().nonnegative(),
  records_without_ad_id: z.number().int().nonnegative(),
  duplicate_ad_ids: z.array(z.string()),
  mixed_currency: z.boolean(),
  data_origins: z.array(z.string()),
  notes: z.array(z.string()),
  analysis_record_ids: z.array(z.string()),
  source_fields: z.array(z.string()),
}).passthrough()

export const skuTotalsSchema = z.object({
  sku_count: z.number().int().nonnegative(),
  record_count: z.number().int().nonnegative(),
  ad_count: z.number().int().nonnegative(),
  campaign_count: z.number().int().nonnegative(),
  net_revenue: nullableDecimal,
  gross_revenue: nullableDecimal,
  ads_revenue: nullableDecimal,
  ads_spend: nullableDecimal,
  contribution_before_ads: nullableDecimal,
  contribution_after_ads: nullableDecimal,
  contribution_margin_percent: nullableDecimal,
  acos_percent: nullableDecimal,
  tacos_percent: nullableDecimal,
  ads_revenue_share_percent: nullableDecimal,
  break_even_spend: nullableDecimal,
  spend_above_break_even: nullableDecimal,
  skus_above_capacity: z.number().int().nonnegative(),
  pre_ads_deficit: nullableDecimal,
  signals: z.record(z.string(), z.number()),
}).passthrough()

const abcClassSchema = z.enum(['A', 'B', 'C'])

export const skuAbcRevenueBucketSchema = z.object({
  sku_count: z.number().int().nonnegative(),
  revenue: nullableDecimal,
  share_percent: nullableDecimal,
}).passthrough()

export const skuAbcUnitsBucketSchema = z.object({
  sku_count: z.number().int().nonnegative(),
  units: z.number().int().nonnegative(),
  share_percent: nullableDecimal,
}).passthrough()

export const skuAbcSchema = z.object({
  revenue: z.object({
    A: skuAbcRevenueBucketSchema,
    B: skuAbcRevenueBucketSchema,
    C: skuAbcRevenueBucketSchema,
    outside: skuAbcRevenueBucketSchema,
  }),
  units: z.object({
    A: skuAbcUnitsBucketSchema,
    B: skuAbcUnitsBucketSchema,
    C: skuAbcUnitsBucketSchema,
    outside: skuAbcUnitsBucketSchema,
  }),
  method: z.string(),
  note: z.string(),
}).passthrough()

export const skuPortfolioItemSchema = z.object({
  sku: z.string(),
  display_name: z.string(),
  titles: z.array(z.string()),
  ad_titles: z.array(z.string()),
  record_count: z.number().int().nonnegative(),
  ad_count: z.number().int().nonnegative(),
  campaign_count: z.number().int().nonnegative(),
  campaigns: z.array(z.string()),
  ad_ids: z.array(z.string()),
  units_sold: z.number().int().nonnegative(),
  net_units: z.number().int().nonnegative(),
  gross_revenue: nullableDecimal,
  returns_amount: nullableDecimal,
  net_revenue: nullableDecimal,
  organic_revenue: nullableDecimal,
  ads_revenue: nullableDecimal,
  ads_spend: nullableDecimal,
  total_cogs: nullableDecimal,
  total_packaging: nullableDecimal,
  total_platform_fees: nullableDecimal,
  total_shipping: nullableDecimal,
  total_taxes: nullableDecimal,
  total_variable_costs: nullableDecimal,
  contribution_before_ads: nullableDecimal,
  contribution_after_ads: nullableDecimal,
  contribution_margin_percent: nullableDecimal,
  acos_percent: nullableDecimal,
  roas: nullableDecimal,
  tacos_percent: nullableDecimal,
  ads_revenue_share_percent: nullableDecimal,
  break_even_spend: nullableDecimal,
  spend_above_break_even: nullableDecimal,
  pre_ads_deficit: nullableDecimal,
  post_ads_gap_to_zero: nullableDecimal,
  signal: skuSignalSchema,
  health_counts: z.record(z.string(), z.number()),
  actions: z.array(z.string()),
  data_origins: z.array(z.string()),
  last_updated_at: nullableText,
  duplicate_ad_ids: z.array(z.string()),
  records_without_ad_id: z.number().int().nonnegative(),
  records_without_sku: z.number().int().nonnegative(),
  abc_revenue_class: abcClassSchema.nullable(),
  abc_revenue_share_percent: nullableDecimal,
  abc_revenue_cumulative_percent: nullableDecimal,
  abc_units_class: abcClassSchema.nullable(),
  abc_units_share_percent: nullableDecimal,
  abc_units_cumulative_percent: nullableDecimal,
}).passthrough()

export const skuPortfolioSchema = z.object({
  query: z.object({
    search: z.string(),
    signal: z.string(),
    cluster: nullableText,
    sort: z.string(),
    order: z.string(),
    page: z.number().int().positive(),
    page_size: z.number().int().positive(),
  }),
  context: skuContextSchema,
  totals: skuTotalsSchema,
  filtered_totals: skuTotalsSchema,
  abc: skuAbcSchema,
  unassigned: z.object({
    record_count: z.number().int().nonnegative(),
    ad_count: z.number().int().nonnegative(),
    net_revenue: nullableDecimal,
    ads_revenue: nullableDecimal,
    ads_spend: nullableDecimal,
    note: z.string(),
  }),
  items: z.array(skuPortfolioItemSchema),
  count: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  page_size: z.number().int().positive(),
  total_pages: z.number().int().positive(),
  facets: z.object({
    signals: z.record(z.string(), z.number()),
    clusters: z.record(z.string(), z.number()),
    campaigns: z.array(z.string()),
  }),
  quality: skuQualitySchema,
}).passthrough()

const costBridgeRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  kind: z.enum(['total', 'cost', 'subtotal']),
  start: decimal,
  end: decimal,
  amount: decimal,
  share_of_net_revenue_percent: nullableDecimal,
  formula: z.string(),
  note: z.string(),
}).passthrough()

const skuAdSchema = z.object({
  analysis_id: z.string(),
  ad_id: nullableText,
  ad_title: z.string(),
  campaign_id: nullableText,
  campaign_name: nullableText,
  listing_type: z.string(),
  sale_price: nullableDecimal,
  units: z.number().int().nonnegative(),
  net_units: z.number().int().nonnegative(),
  net_revenue: nullableDecimal,
  ads_revenue: nullableDecimal,
  ads_spend: nullableDecimal,
  contribution_before_ads: nullableDecimal,
  contribution_after_ads: nullableDecimal,
  acos_percent: nullableDecimal,
  break_even_acos_percent: nullableDecimal,
  acos_above_break_even: z.boolean().nullable(),
  tacos_percent: nullableDecimal,
  roas: nullableDecimal,
  ads_revenue_share_percent: nullableDecimal,
  lost_impression_share_budget: nullableDecimal,
  lost_impression_share_rank: nullableDecimal,
  health_cluster: z.string(),
  recommended_action: z.string(),
  data_origin: z.string(),
  updated_at: z.string(),
}).passthrough()

export const skuDetailSchema = z.object({
  context: skuContextSchema,
  sku: z.string(),
  identity: z.object({
    sku: z.string(),
    display_name: z.string(),
    titles: z.array(z.string()),
    ad_titles: z.array(z.string()),
    campaigns: z.array(z.string()),
    ad_ids: z.array(z.string()),
    record_count: z.number().int().nonnegative(),
    ad_count: z.number().int().nonnegative(),
    last_updated_at: nullableText,
  }).passthrough(),
  metrics: skuPortfolioItemSchema,
  cost_bridge: z.object({
    rows: z.array(costBridgeRowSchema),
    reconciles: z.boolean(),
    difference: nullableDecimal,
    rounding_note: z.string(),
    definition: z.string(),
  }).passthrough(),
  ads: z.array(skuAdSchema),
  decision: z.object({
    signal: skuSignalSchema,
    break_even_spend: nullableDecimal,
    spend_above_break_even: nullableDecimal,
    pre_ads_deficit: nullableDecimal,
    post_ads_gap_to_zero: nullableDecimal,
    ads_revenue_share_percent: nullableDecimal,
    highlights: z.array(z.object({
      code: z.string(),
      severity: z.enum(['critical', 'attention', 'info', 'positive', 'limitation']),
      title: z.string(),
      observation: z.string(),
      decision_support: z.string(),
    }).passthrough()),
  }).passthrough(),
  formulas: z.array(z.object({
    metric: z.string(),
    label: z.string(),
    formula: z.string(),
    source_fields: z.string(),
  }).passthrough()),
  quality: skuQualitySchema,
  records: z.array(z.object({
    analysis_id: z.string(),
    title: z.string(),
    ad_id: nullableText,
    campaign_id: nullableText,
    campaign_name: nullableText,
    updated_at: z.string(),
    data_origin: z.string(),
    status: z.string(),
  }).passthrough()),
}).passthrough()

export type SkuContext = z.infer<typeof skuContextSchema>
export type SkuQuality = z.infer<typeof skuQualitySchema>
export type SkuTotals = z.infer<typeof skuTotalsSchema>
export type SkuAbc = z.infer<typeof skuAbcSchema>
export type SkuPortfolioItem = z.infer<typeof skuPortfolioItemSchema>
export type SkuPortfolioResponse = z.infer<typeof skuPortfolioSchema>
export type SkuDetailResponse = z.infer<typeof skuDetailSchema>
export type SkuAd = z.infer<typeof skuAdSchema>
export type SkuSignal = z.infer<typeof skuSignalSchema>
export type CostBridgeRow = z.infer<typeof costBridgeRowSchema>
