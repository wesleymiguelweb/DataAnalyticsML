import type { ConversionFunnelPayload } from '../../../frontend/contracts/analytics'
import { type DecimalString } from '../../lib/format'

export type Analysis = {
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

export type Summary = {
  total_analyses: number
  total_net_revenue: DecimalString
  total_organic_revenue: DecimalString
  total_ads_revenue: DecimalString
  total_spend: DecimalString
  total_contribution_after_ads: DecimalString
  // Razão sobre denominador nulo chega como `null` (indefinida), nunca "0".
  average_acos: DecimalString | null
  average_tacos: DecimalString | null
  average_roas: DecimalString | null
  average_margin: DecimalString | null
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

export type Promotion = {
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

export type DecisionHighlight = {
  severity: 'info' | 'attention' | 'limitation'
  title: string
  observation: string
  decision_support: string
}

export type KnowledgeAnswer = {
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

export type MarketplaceFunnel = ConversionFunnelPayload
