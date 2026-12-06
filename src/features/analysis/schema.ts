import { z } from 'zod'

export const analysisTypeSchema = z.enum(['descriptive', 'exploratory', 'diagnostic', 'predictive'])
export type AnalysisType = z.infer<typeof analysisTypeSchema>

export const templateSchema = z.object({
  template_id: z.string(),
  analysis_type: z.string(),
  label_pt: z.string(),
}).passthrough()

export const templatesSchema = z.object({
  items: z.array(templateSchema),
  routine_questions: z.array(z.object({
    question_id: z.string(),
    label: z.string(),
    hint: z.string(),
    template_id: z.string(),
    grain: z.enum(['account', 'sku', 'campaign', 'ad']),
  }).passthrough()).optional().default([]),
}).passthrough()

const nullableDecimal = z.string().nullable()
const nullableText = z.string().nullable()

export const analysisVisualSchema = z.object({
  visual_id: z.string(),
  kind: z.string(),
  title: z.string(),
  headline: nullableText,
  reading: z.string(),
  action: nullableText,
  guide: z.object({
    when_to_use: z.string(),
    example: z.string(),
    avoid: z.string(),
  }).passthrough(),
  status: z.enum(['ok', 'partial', 'unavailable']),
  reason: nullableText,
  unit: z.string(),
  x_field: z.string(),
  series: z.array(z.object({ key: z.string(), label: z.string() }).passthrough()),
  data: z.array(z.record(z.string(), z.unknown())),
  summary: z.record(z.string(), z.unknown()),
}).passthrough()

export const analysisProfileMetricSchema = z.object({
  metric_id: z.string(),
  unit: z.string(),
  status: z.string(),
  count: z.number().int().nonnegative(),
  missing: z.number().int().nonnegative(),
  min: nullableDecimal,
  median: nullableDecimal,
  p90: nullableDecimal,
  max: nullableDecimal,
}).passthrough()

export const analysisProfileSchema = z.object({
  entity_grain: z.string(),
  entity_count: z.number().int().nonnegative(),
  metrics: z.array(analysisProfileMetricSchema),
}).passthrough()

export const analysisRunSchema = z.object({
  analysis_id: z.string(),
  analysis_type: analysisTypeSchema,
  template_id: z.string(),
  label_pt: z.string(),
  query_fingerprint: z.string(),
  metric_catalog_version: z.string(),
  analysis_catalog_version: z.string(),
  workspace_ids: z.array(z.string()),
  profile_ids: z.array(z.string()),
  source_ids: z.array(z.string()),
  period: z.object({ from: nullableText, to: nullableText }),
  timezone: z.string(),
  currency_code: nullableText,
  grain: z.string(),
  filters_applied: z.record(z.string(), z.unknown()),
  data_as_of: nullableText,
  calculated_at: z.string(),
  status: z.enum(['ok', 'partial', 'unavailable']),
  coverage: z.object({
    records_analyzed: z.number().int().nonnegative(),
    records_available: z.number().int().nonnegative(),
    is_complete: z.boolean(),
  }),
  quality: z.record(z.string(), z.unknown()),
  lineage: z.record(z.string(), z.unknown()),
  methodology: z.record(z.string(), z.unknown()),
  metrics: z.array(z.object({
    metric_id: z.string(),
    value: nullableDecimal,
    unit: z.string(),
    status: z.string(),
    formula_version: z.string(),
    grain: z.string(),
    data_as_of: nullableText,
    calculated_at: z.string(),
    warnings: z.array(z.string()),
  }).passthrough()),
  rows: z.array(z.record(z.string(), z.unknown())),
  profile: analysisProfileSchema.optional().default({ entity_grain: '', entity_count: 0, metrics: [] }),
  visuals: z.array(analysisVisualSchema).optional().default([]),
  result: z.record(z.string(), z.unknown()).optional().default({}),
  planning: z.object({
    targets: z.array(z.object({
      target_id: z.string().nullable(),
      metric_id: z.string(),
      target_value: nullableDecimal,
      actual_value: nullableDecimal,
      attainment_percent: nullableDecimal,
      status: z.string(),
    }).passthrough()),
    guardrails: z.array(z.object({
      guardrail_id: z.string().nullable(),
      metric_id: z.string(),
      observed_value: nullableDecimal,
      min_value: nullableDecimal,
      max_value: nullableDecimal,
      status: z.string(),
    }).passthrough()),
    manual_entries_applied: z.array(z.string()),
  }).passthrough().optional(),
  warnings: z.array(z.string()),
}).passthrough()

export type AnalysisRun = z.infer<typeof analysisRunSchema>
export type AnalysisTemplate = z.infer<typeof templateSchema>
export type AnalysisVisual = z.infer<typeof analysisVisualSchema>
export type AnalysisProfile = z.infer<typeof analysisProfileSchema>
export type RoutineQuestion = z.infer<typeof templatesSchema>['routine_questions'][number]

export const quickOptionsSchema = z.object({
  dimensions: z.array(z.object({ id: z.string(), label: z.string() }).passthrough()),
  metrics: z.array(z.object({
    metric_id: z.string(),
    label: z.string(),
    unit: z.string(),
    kind: z.enum(['additive', 'ratio']),
  }).passthrough()),
}).passthrough()

const nullablePeriod = z.object({ from: nullableText, to: nullableText })

export const quickAnalysisSchema = analysisRunSchema.extend({
  summary: z.object({
    dimension: z.string(),
    metric_id: z.string(),
    metric_label: z.string(),
    metric_kind: z.enum(['additive', 'ratio']),
    unit: z.string(),
    entity_count: z.number().int().nonnegative(),
    rows_shown: z.number().int().nonnegative(),
    total: nullableDecimal,
    positive_total: nullableDecimal,
    top_n_share_percent: nullableDecimal,
    entities_for_80_percent: z.number().int().nonnegative().nullable(),
    concentration_share_percent: nullableDecimal,
    other_count: z.number().int().nonnegative(),
    other_value: nullableDecimal,
  }).passthrough(),
  comparison: z.object({
    status: z.string(),
    reason: nullableText,
    period: nullablePeriod,
    value: nullableDecimal,
    delta: nullableDecimal,
    delta_percent: nullableDecimal,
  }).passthrough(),
  year_to_date: z.object({
    status: z.string(),
    reason: nullableText,
    year: z.number().int().nullable(),
    period: nullablePeriod,
    value: nullableDecimal,
    periods_covered: z.number().int().nonnegative(),
  }).passthrough(),
  visual: analysisVisualSchema.nullable(),
}).passthrough()

export type QuickOptions = z.infer<typeof quickOptionsSchema>
export type QuickAnalysis = z.infer<typeof quickAnalysisSchema>
