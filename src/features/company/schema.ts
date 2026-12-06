import { z } from 'zod'

export const taxRegimeSchema = z.enum([
  'not_declared',
  'simples_nacional',
  'lucro_presumido',
  'lucro_real',
])
export type TaxRegime = z.infer<typeof taxRegimeSchema>

const nullableDecimal = z.string().nullable()

export const companyProfileSchema = z.object({
  workspace_id: z.string(),
  profile_id: z.string(),
  tax_regime: taxRegimeSchema,
  tax_regime_label: z.string(),
  effective_tax_rate_percent: nullableDecimal,
  monthly_fixed_cost: nullableDecimal,
  min_margin_guardrail_percent: nullableDecimal,
  currency_code: z.string(),
  timezone: z.string(),
  updated_at: z.string().nullable(),
}).passthrough()

export type CompanyProfile = z.infer<typeof companyProfileSchema>

export const readinessSchema = z.object({
  items: z.record(z.string(), z.object({
    enabled: z.boolean(),
    reason: z.string().nullable(),
  }).passthrough()),
}).passthrough()

export type CompanyReadiness = z.infer<typeof readinessSchema>

const dreLineSchema = z.object({
  key: z.string(),
  label: z.string(),
  amount: nullableDecimal,
  formula: z.string(),
  source: z.string(),
  status: z.string(),
}).passthrough()

export const companyDreSchema = z.object({
  context: z.object({
    tax_regime: z.string(),
    effective_tax_rate_percent: nullableDecimal,
    currency_code: z.string(),
    timezone: z.string(),
    records_analyzed: z.number().int().nonnegative(),
  }).passthrough(),
  lines: z.array(dreLineSchema),
  totals: z.object({
    channel_contribution_after_ads: nullableDecimal,
    company_profit: nullableDecimal,
    company_margin_percent: nullableDecimal,
    channel_tax_amount: nullableDecimal,
    company_tax_amount: nullableDecimal,
    difference_vs_channel: nullableDecimal,
  }).passthrough(),
  guardrail: z.object({
    min_margin_percent: nullableDecimal,
    company_margin_percent: nullableDecimal,
    status: z.string(),
  }).passthrough(),
  reconciliation: z.object({
    formula: z.string(),
    note: z.string(),
  }).passthrough(),
  warnings: z.array(z.string()),
  status: z.string(),
}).passthrough()

export type CompanyDre = z.infer<typeof companyDreSchema>

export const markupSchema = z.object({
  status: z.string(),
  inputs: z.record(z.string(), z.unknown()),
  rates: z.record(z.string(), nullableDecimal),
  markup_multiplier: nullableDecimal,
  recommended_unit_price: nullableDecimal,
  dre: z.object({
    volume: z.number().int().nonnegative(),
    revenue: nullableDecimal,
    variable_cost: nullableDecimal,
    contribution_margin: nullableDecimal,
    fixed_cost: nullableDecimal,
    operating_profit: nullableDecimal,
    operating_margin_percent: nullableDecimal,
    target_achieved: z.boolean().nullable(),
  }).passthrough().nullable(),
  warnings: z.array(z.string()),
  formula: z.string(),
}).passthrough()

export type MarkupResult = z.infer<typeof markupSchema>
