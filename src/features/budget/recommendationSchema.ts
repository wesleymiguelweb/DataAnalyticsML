import { z } from 'zod'

const nullableDecimal = z.string().nullable()

export const allocationRecommendationSchema = z.object({
  status: z.string(),
  currency_code: z.string(),
  calculated_at: z.string(),
  envelope_amount: nullableDecimal,
  test_reserve_percent: nullableDecimal,
  test_reserve_amount: nullableDecimal,
  distributable_amount: nullableDecimal,
  suggested_total: nullableDecimal,
  campaigns_considered: z.number(),
  campaigns_eligible: z.number(),
  warnings: z.array(z.string()).optional().default([]),
  items: z.array(
    z.object({
      campaign_id: z.string().nullable(),
      campaign_name: z.string().nullable(),
      origin: z.string().nullable(),
      current_spend: nullableDecimal,
      attributed_revenue: nullableDecimal,
      acos_percent: nullableDecimal,
      roas: nullableDecimal,
      contribution_after_ads: nullableDecimal,
      score: nullableDecimal,
      score_basis: z.string(),
      current_allocated: nullableDecimal,
      effective_spend_recorded: nullableDecimal,
      suggested_amount: nullableDecimal,
      suggested_delta_vs_allocated: nullableDecimal,
      verdict: z.string(),
      action: z.string(),
    }).passthrough(),
  ),
}).passthrough()

export type AllocationRecommendation = z.infer<typeof allocationRecommendationSchema>
