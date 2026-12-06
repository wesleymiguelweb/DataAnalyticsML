/**
 * Tipos TypeScript para o módulo de Gestão de Campanhas e Anúncios.
 * Usado pela tela de Ads com importação via planilha.
 *
 * Valores monetários chegam como DecimalString (nunca float).
 * Percentuais chegam em pontos percentuais (7.2 = 7,2%).
 * null significa dado indisponível — NUNCA converter para 0.
 */

export type DecimalString = string;

export type MetricStatus =
  | "complete_actual"
  | "partial_actual"
  | "manual_completed"
  | "estimated"
  | "unavailable";

export type ListingType = "premium" | "classico" | "unknown";

export type AttributionRule =
  | "last_click"
  | "last_click_or_view"
  | "platform_default"
  | null;

// ─── Fato diário de Ads ────────────────────────────────────────────────────

export interface AdsDailyFact {
  fact_date: string;               // "YYYY-MM-DD"
  campaign_id: string | null;
  campaign_name: string | null;
  ad_group_id: string | null;
  ad_group_name: string | null;
  ad_id: string | null;
  listing_id: string | null;
  listing_title: string | null;
  sku: string | null;
  listing_type: ListingType | null;
  impressions: number | null;
  clicks: number | null;
  attributed_orders: number | null;
  attributed_units: number | null;
  attributed_revenue: DecimalString | null;
  spend: DecimalString;
  attribution_window_days: number | null;
  attribution_rule: AttributionRule;
  currency: string;
}

// ─── Venda orgânica diária por anúncio ────────────────────────────────────

export interface OrganicDailyFact {
  fact_date: string;
  listing_id: string;
  listing_title: string | null;
  sku: string | null;
  listing_type: ListingType | null;
  organic_impressions: number | null;
  organic_clicks: number | null;
  organic_orders: number | null;
  organic_units: number | null;
  organic_revenue: DecimalString | null;
  sale_fee: DecimalString | null;
  seller_shipping: DecimalString | null;
  packaging: DecimalString | null;
  cogs: DecimalString | null;
  taxes: DecimalString | null;
  cancellations: DecimalString | null;
  returns: DecimalString | null;
  currency: string;
}

// ─── KPIs agregados de uma campanha ───────────────────────────────────────

export interface CampaignKPIs {
  campaign_id: string;
  campaign_name: string | null;
  period_start: string;
  period_end: string;
  currency: string;
  // Totais Ads
  total_spend: DecimalString | null;
  total_attributed_revenue: DecimalString | null;
  total_impressions: number | null;
  total_clicks: number | null;
  total_attributed_orders: number | null;
  total_attributed_units: number | null;
  // Métricas derivadas (calculadas no backend)
  acos_percent: DecimalString | null;       // SUM(spend)/SUM(receita_atribuida)*100
  roas_multiple: DecimalString | null;      // SUM(receita_atribuida)/SUM(spend)
  ctr_percent: DecimalString | null;        // SUM(cliques)/SUM(impressoes)*100
  cpc: DecimalString | null;               // SUM(spend)/SUM(cliques)
  cvr_percent: DecimalString | null;       // SUM(pedidos)/SUM(cliques)*100
  // Cobertura
  coverage_status: MetricStatus;
  attribution_window_days: number | null;
  attribution_rule: AttributionRule;
  ad_count: number;
  days_with_data: number;
}

// ─── KPIs agregados por anúncio (nível MLB) ───────────────────────────────

export interface AdDetailKPIs {
  listing_id: string;
  listing_title: string | null;
  sku: string | null;
  listing_type: ListingType | null;
  campaign_id: string | null;
  campaign_name: string | null;
  period_start: string;
  period_end: string;
  currency: string;
  // Ads
  ads_spend: DecimalString | null;
  ads_attributed_revenue: DecimalString | null;
  ads_impressions: number | null;
  ads_clicks: number | null;
  ads_attributed_orders: number | null;
  acos_percent: DecimalString | null;
  roas_multiple: DecimalString | null;
  ctr_percent: DecimalString | null;
  cpc: DecimalString | null;
  cvr_percent: DecimalString | null;
  // Orgânico
  organic_impressions: number | null;
  organic_clicks: number | null;
  organic_orders: number | null;
  organic_revenue: DecimalString | null;
  // Financeiro (margem)
  sale_fee: DecimalString | null;
  seller_shipping: DecimalString | null;
  packaging: DecimalString | null;
  cogs: DecimalString | null;
  taxes: DecimalString | null;
  cancellations: DecimalString | null;
  returns: DecimalString | null;
  // Métricas de rentabilidade (calculadas no backend)
  contribution_margin: DecimalString | null;    // receita - cogs - tarifa - frete - embalagem - imposto
  contribution_margin_pct: DecimalString | null;
  tacos_percent: DecimalString | null;          // spend / receita_organica_total * 100
  break_even_acos: DecimalString | null;        // margem_contribuicao / receita_atribuida * 100
  coverage_status: MetricStatus;
  coverage_detail: string | null;
}

// ─── Árvore de campanhas → grupos → anúncios ──────────────────────────────

export interface AdNode {
  ad_id: string | null;
  listing_id: string | null;
  listing_title: string | null;
  sku: string | null;
  listing_type: ListingType | null;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  acos_percent: DecimalString | null;
  coverage_status: MetricStatus;
}

export interface AdGroupNode {
  group_id: string | null;
  group_name: string | null;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  acos_percent: DecimalString | null;
  ad_count: number;
  ads: AdNode[];
}

export interface CampaignTreeNode {
  campaign_id: string;
  campaign_name: string | null;
  spend: DecimalString | null;
  attributed_revenue: DecimalString | null;
  acos_percent: DecimalString | null;
  group_count: number;
  groups: AdGroupNode[];
}

export interface CampaignTreeResponse {
  workspace_id: string;
  profile_id: string;
  period_start: string;
  period_end: string;
  currency: string;
  campaigns: CampaignTreeNode[];
  coverage_status: MetricStatus;
  data_as_of: string | null;
}

// ─── Resposta de importação ────────────────────────────────────────────────

export interface AdsImportResponse {
  status: "ok" | "partial" | "error";
  rows_accepted: number;
  rows_rejected: number;
  errors: string[];
  warnings: string[];
  import_batch_id: string;
  data_as_of: string;
}

// ─── Filtros de período e conta ────────────────────────────────────────────

export interface AdsFilterParams {
  workspace_id: string;
  profile_id: string;
  period_start: string;    // "YYYY-MM-DD"
  period_end: string;
  campaign_id?: string;
  listing_id?: string;
  sku?: string;
  listing_type?: ListingType;
  attribution_window_days?: number;
  currency?: string;
  granularity?: "day" | "week" | "month";
}
