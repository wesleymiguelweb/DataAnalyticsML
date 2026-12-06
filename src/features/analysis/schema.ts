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
}).passthrough()

const nullableDecimal = z.string().nullable()
const nullableText = z.string().nullable()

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
  result: z.record(z.string(), z.unknown()),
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
