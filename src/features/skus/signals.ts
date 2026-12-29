import type { Tone } from '../../design-system/primitives'
import type { SkuSignal } from './schema'

export type SignalMeta = {
  label: string
  shortLabel: string
  tone: Tone
  description: string
}

export const SIGNAL_META: Record<SkuSignal, SignalMeta> = {
  profitable: {
    label: 'Contribui após Ads',
    shortLabel: 'Contribui',
    tone: 'positive',
    description:
      'A contribuição declarada permanece positiva depois do gasto efetivo em Ads.',
  },
  post_ads_deficit: {
    label: 'Mídia acima da capacidade',
    shortLabel: 'Mídia acima',
    tone: 'negative',
    description:
      'A contribuição antes de Ads é positiva, mas o gasto em mídia a leva abaixo de zero.',
  },
  pre_ads_deficit: {
    label: 'Déficit antes de Ads',
    shortLabel: 'Déficit pré-Ads',
    tone: 'negative',
    description:
      'Preço, custos, tarifas, frete ou impostos já deixam a contribuição negativa antes da mídia.',
  },
  break_even: {
    label: 'No ponto de equilíbrio',
    shortLabel: 'Equilíbrio',
    tone: 'warning',
    description:
      'A contribuição depois de Ads é exatamente zero nas premissas declaradas.',
  },
  no_media: {
    label: 'Sem gasto em mídia',
    shortLabel: 'Sem mídia',
    tone: 'neutral',
    description:
      'Não há gasto em Ads declarado; a leitura é sobre a contribuição antes de mídia.',
  },
}

export const SIGNAL_ORDER: SkuSignal[] = [
  'pre_ads_deficit',
  'post_ads_deficit',
  'break_even',
  'no_media',
  'profitable',
]

export const ORIGIN_LABELS: Record<string, string> = {
  demo_seed: 'Demonstração em memória',
  manual_entry: 'Entrada manual',
  imported: 'Origem importada',
  imported_reports: 'Relatórios importados',
  ml_sales: 'Vendas BR (ML)',
  ml_top_sales: 'Top Vendas (ML)',
  ml_ads: 'Product Ads (ML)',
  ml_listing_performance: 'Desempenho das Publicações (ML)',
  ml_promo_recommendations: 'Promoções Sugeridas (ML)',
  ml_business_evolution: 'Evolução do Negócio (ML)',
  ml_sale_problems: 'Vendas com problemas (ML)',
  mixed: 'Origens misturadas',
  none: 'Origem não declarada',
}

export const ORIGIN_SHORT_LABELS: Record<string, string> = {
  demo_seed: 'Demonstração',
  manual_entry: 'Manual',
  imported: 'Importado',
  imported_reports: 'Importados',
  ml_sales: 'Vendas BR',
  ml_top_sales: 'Top Vendas',
  ml_ads: 'Product Ads',
  ml_listing_performance: 'Publicações',
  ml_promo_recommendations: 'Promoções ML',
  ml_business_evolution: 'Evolução',
  ml_sale_problems: 'Problemas',
  mixed: 'Misturada',
  none: 'Não declarada',
}

export const HEALTH_LABELS: Record<string, string> = {
  champion: 'Campeão',
  drain: 'Dreno',
  opportunity_budget: 'Escalar verba',
  opportunity_rank: 'Otimizar rank',
}

export const ACTION_LABELS: Record<string, string> = {
  scale_budget: 'Avaliar aumento de verba',
  reduce_bid: 'Revisar lance de CPC',
  pause_ad: 'Avaliar pausa do anúncio',
  adjust_price: 'Revisar preço ou promoção',
  maintain: 'Manter e monitorar',
}

export const SEVERITY_TONE: Record<string, Tone> = {
  critical: 'negative',
  attention: 'warning',
  info: 'info',
  positive: 'positive',
  limitation: 'neutral',
}

export function originLabel(value: string | null | undefined): string {
  if (!value) return 'Origem não declarada'
  return ORIGIN_LABELS[value] ?? value
}

export function originShortLabel(value: string): string {
  return ORIGIN_SHORT_LABELS[value] ?? value
}

export function healthLabel(value: string): string {
  return HEALTH_LABELS[value] ?? value
}

export function actionLabel(value: string): string {
  return ACTION_LABELS[value] ?? value
}
