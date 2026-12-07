import { z } from 'zod'

const nullableDecimal = z.string().nullable()

export const productCalculatorResultSchema = z.object({
  status: z.string(),
  coverage_status: z.string(),
  value_origin: z.string(),
  currency_code: z.string(),
  calculated_at: z.string(),
  inputs: z.record(z.string(), z.unknown()).optional().default({}),
  breakdown: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      amount: nullableDecimal,
      direction: z.string().optional(),
      status: z.string(),
    }).passthrough(),
  ),
  totals: z.object({
    shipping_effect: nullableDecimal.optional(),
    total_costs_pre_ads: nullableDecimal,
    advertising_cost_per_unit: nullableDecimal,
    total_costs_post_ads: nullableDecimal,
  }).passthrough(),
  results: z.object({
    profit_before_ads: nullableDecimal,
    margin_before_ads_percent: nullableDecimal,
    profit_after_ads: nullableDecimal,
    margin_after_ads_percent: nullableDecimal,
    roi_on_product_cost_percent: nullableDecimal,
    roi_after_ads_on_product_cost_percent: nullableDecimal,
    minimum_price_before_ads: nullableDecimal,
    minimum_price_after_ads: nullableDecimal,
    acos_target_percent: nullableDecimal,
    tacos_percent: nullableDecimal,
    break_even_tacos_percent: nullableDecimal,
    minimum_roas: nullableDecimal,
    minimum_roas_status: z.string(),
    estimated_units_from_visits: nullableDecimal,
    estimated_profit_after_ads: nullableDecimal,
  }).passthrough(),
  verdict: z.string(),
  unavailable_components: z.array(z.string()),
  missing_labels: z.array(z.string()),
  warnings: z.array(z.string()).optional().default([]),
}).passthrough()

export type ProductCalculatorResult = z.infer<typeof productCalculatorResultSchema>

export const categoryFeesSchema = z.object({
  status: z.string(),
  items: z.array(
    z.object({
      category_name: z.string(),
      listing_type: z.string(),
      price_band_label: z.string(),
      effective_fee_percent: z.string().nullable(),
      lines: z.number(),
      currency_code: z.string(),
    }).passthrough(),
  ),
  total: z.number(),
}).passthrough()

export type CategoryFeesResponse = z.infer<typeof categoryFeesSchema>
