import { z } from 'zod'

export const orderDreGroupSchema = z.object({
  key: z.string(),
  entity_id: z.string(),
  entity_type: z.string(),
  line_count: z.number().int(),
  recognized_line_count: z.number().int(),
  quantity: z.string().nullable(),
  gross_revenue: z.string().nullable(),
  net_revenue: z.string().nullable(),
  excluded_cancelled_revenue: z.string().nullable().optional(),
  excluded_returned_revenue: z.string().nullable().optional(),
  sale_fee: z.string().nullable(),
  shipping_cost: z.string().nullable(),
  tax_amount: z.string().nullable(),
  ml_adjustments: z.string().nullable().optional(),
  other_costs: z.string().nullable().optional(),
  cogs: z.string().nullable(),
  contribution_before_ads: z.string().nullable(),
  contribution_margin_before_ads: z.string().nullable(),
  coverage_status: z.string(),
  incomplete: z.boolean(),
  unassigned: z.boolean().optional(),
})

export const orderDreSchema = z.object({
  status: z.string(),
  coverage_status: z.string(),
  currency_code: z.string().nullable(),
  period: z.object({ from: z.string().nullable(), to: z.string().nullable() }),
  available_period: z.object({ from: z.string().nullable(), to: z.string().nullable() }),
  metrics: z.object({
    gross_revenue: z.string().nullable(),
    net_revenue: z.string().nullable(),
    discounts: z.string().nullable(),
    sale_fee: z.string().nullable(),
    shipping_cost: z.string().nullable(),
    tax_amount: z.string().nullable(),
    ml_adjustments: z.string().nullable().optional(),
    other_costs: z.string().nullable().optional(),
    refund_amount: z.string().nullable(),
    cogs: z.string().nullable(),
    contribution_before_ads: z.string().nullable(),
    contribution_after_ads: z.string().nullable(),
    attributed_ads_spend: z.string().nullable(),
    contribution_margin_before_ads: z.string().nullable(),
    average_order_value: z.string().nullable().optional(),
  }),
  orders: z.array(orderDreGroupSchema),
  orders_total: z.number().int().optional(),
  skus_total: z.number().int().optional(),
  skus: z.array(orderDreGroupSchema),
  unassigned: z.boolean(),
  unassigned_net_revenue: z.string().nullable(),
  mixed_currency: z.boolean(),
  unavailable_components: z.array(z.string()),
  warnings: z.array(z.string()),
})

const healthPeriodSchema = z.object({ from: z.string().nullable(), to: z.string().nullable() })

// Sem pedido identificável o servidor devolve contagens e taxas nulas (indisponível, nunca 0).
export const accountHealthSchema = z.object({
  status: z.string(),
  score: z.string().nullable(),
  label: z.string(),
  total_orders: z.number().int().nullable(),
  cancelled_orders: z.number().int().nullable(),
  returned_orders: z.number().int().nullable(),
  recognized_orders: z.number().int().nullable(),
  cancellation_rate_percent: z.string().nullable(),
  return_rate_percent: z.string().nullable(),
  unavailable_components: z.array(z.string()),
  period: healthPeriodSchema.optional(),
  available_period: healthPeriodSchema.optional(),
  data_as_of: z.string().nullable().optional(),
})

export type AccountHealth = z.infer<typeof accountHealthSchema>
export type OrderDreGroup = z.infer<typeof orderDreGroupSchema>
export type OrderDre = z.infer<typeof orderDreSchema>
