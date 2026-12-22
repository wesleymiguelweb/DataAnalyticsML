/** Nomes de campo do servidor → como o gestor fala. Nome desconhecido vira texto sem sublinhado. */
const LABELS: Record<string, string> = {
  acos_percent: 'ACOS', acos: 'ACOS', roas: 'ROAS', tacos: 'TACOS', tacos_percent: 'TACOS', cpc: 'CPC',
  ctr_percent: 'CTR', cvr_percent: 'conversão', spend: 'gasto em Ads', ads_spend: 'gasto em Ads',
  ads_attributed_orders: 'pedidos atribuídos a Ads', attributed_orders: 'pedidos atribuídos a Ads',
  ads_attributed_revenue: 'receita atribuída a Ads', attributed_revenue: 'receita atribuída a Ads',
  ads_attributed_revenue_direct: 'receita direta de Ads', ads_attributed_revenue_indirect: 'receita indireta de Ads',
  direct_indirect_order_split: 'divisão direta/indireta', organic_orders_split: 'pedidos orgânicos',
  organic_revenue: 'receita orgânica', causal_incrementality: 'venda incremental de Ads',
  total_profile_sales: 'faturamento total da conta', visit_sessions: 'visitas',
  company_tax: 'imposto da empresa', tax_amount: 'imposto', fixed_cost: 'custo fixo', net_profit: 'lucro líquido',
  effective_tax_rate_percent: 'alíquota de imposto', cogs: 'custo do produto', net_revenue: 'receita líquida', contribution_before_ads: 'contribuição antes de Ads',
  contribution_after_ads: 'contribuição após Ads', sale_fee: 'tarifa', shipping_cost: 'frete',
  operating_profit: 'resultado operacional', company_profit: 'lucro da empresa', cash: 'caixa',
  mixed_currency: 'moedas misturadas',
}

export function fieldLabel(id: string): string {
  return LABELS[id] ?? id.replace(/_/g, ' ')
}

export function fieldList(ids: string[]): string {
  return [...new Set(ids.map(fieldLabel))].join(', ')
}
