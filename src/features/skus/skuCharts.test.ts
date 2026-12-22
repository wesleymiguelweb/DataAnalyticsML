import { expect, test } from 'vitest'
import {
  skuBubbleMatrixOption,
  skuContributionTreemapOption,
  skuConversionLollipopOption,
  skuInvestmentVsRevenueOption,
  skuPortfolioWaterfallOption,
  summarizeSkuStory,
} from './skuCharts'
import type { SkuPortfolioItem, SkuTotals } from './schema'

function sampleItem(overrides: Partial<SkuPortfolioItem> = {}): SkuPortfolioItem {
  return {
    sku: 'SKU-100',
    display_name: 'Kit Ferramentas Premium',
    titles: ['Kit Ferramentas'],
    ad_titles: ['Kit Ferramentas Ads'],
    record_count: 1,
    ad_count: 1,
    campaign_count: 1,
    campaigns: ['Campanha Alpha'],
    ad_ids: ['MLB100'],
    units_sold: 20,
    net_units: 20,
    gross_revenue: '2500.00',
    returns_amount: '0.00',
    net_revenue: '2000.00',
    organic_revenue: '1200.00',
    ads_revenue: '800.00',
    ads_spend: '200.00',
    total_cogs: '600.00',
    unit_cogs: '30.00',
    total_packaging: '40.00',
    total_platform_fees: '320.00',
    total_shipping: '180.00',
    total_taxes: '100.00',
    total_variable_costs: '640.00',
    contribution_before_ads: '760.00',
    contribution_after_ads: '560.00',
    contribution_margin_percent: '28.00',
    acos_percent: '25.00',
    roas: '4.00',
    tacos_percent: '10.00',
    ads_revenue_share_percent: '40.00',
    break_even_spend: '760.00',
    spend_above_break_even: '0.00',
    pre_ads_deficit: '0.00',
    post_ads_gap_to_zero: '0.00',
    visits: 420,
    conversion_percent: '4.76',
    conversion_delta_pp: '-0.85',
    signal: 'profitable',
    health_counts: { champion: 1 },
    actions: ['Escalar'],
    data_origins: ['ml_sales', 'ml_ads'],
    last_updated_at: '2026-12-20T10:00:00Z',
    duplicate_ad_ids: [],
    records_without_ad_id: 0,
    records_without_sku: 0,
    abc_revenue_class: 'A',
    abc_revenue_share_percent: '65.00',
    abc_revenue_cumulative_percent: '65.00',
    abc_units_class: 'A',
    abc_units_share_percent: '60.00',
    abc_units_cumulative_percent: '60.00',
    ...overrides,
  }
}

const sampleTotals: SkuTotals = {
  sku_count: 2,
  record_count: 2,
  ad_count: 2,
  campaign_count: 1,
  net_revenue: '3000.00',
  gross_revenue: '3600.00',
  ads_revenue: '1300.00',
  ads_spend: '500.00',
  contribution_before_ads: '900.00',
  contribution_after_ads: '400.00',
  contribution_margin_percent: '13.33',
  acos_percent: '38.46',
  tacos_percent: '16.67',
  ads_revenue_share_percent: '43.33',
  break_even_spend: '900.00',
  spend_above_break_even: '120.00',
  skus_above_capacity: 1,
  pre_ads_deficit: '0.00',
  missing_cogs_count: 0,
  signals: { profitable: 1, post_ads_deficit: 1 },
}

test('skuBubbleMatrixOption embeds sku payload and scales bubbles by revenue', () => {
  const big = sampleItem({ sku: 'SKU-BIG', net_revenue: '4000.00', tacos_percent: '8.00', contribution_margin_percent: '30.00' })
  const small = sampleItem({
    sku: 'SKU-SMALL',
    net_revenue: '400.00',
    tacos_percent: '25.00',
    contribution_margin_percent: '-5.00',
    signal: 'post_ads_deficit',
    spend_above_break_even: '120.00',
  })

  const option = skuBubbleMatrixOption([big, small], 'BRL', 'tacos_bubble')
  const series = option.series as Array<{ data: Array<{ sku?: string; symbolSize?: number }> }>
  const allPoints = series.flatMap((s) => s.data)
  const bigPoint = allPoints.find((p) => p.sku === 'SKU-BIG')
  const smallPoint = allPoints.find((p) => p.sku === 'SKU-SMALL')

  expect(bigPoint).toBeDefined()
  expect(smallPoint).toBeDefined()
  expect(bigPoint!.symbolSize ?? 0).toBeGreaterThan(smallPoint!.symbolSize ?? 0)
})

test('skuPortfolioWaterfallOption reconciles revenue through costs to post-ads result', () => {
  const items = [sampleItem()]
  const option = skuPortfolioWaterfallOption(items, 'BRL')
  const series = option.series as Array<{ data: Array<{ value: number }> }>
  expect(series).toHaveLength(2)
  expect(series[1].data[0].value).toBe(2000)
  expect(series[1].data[7].value).toBe(600)
})

test('skuConversionLollipopOption ranks SKUs with visits and preserves sku click payload', () => {
  const items = [
    sampleItem({ sku: 'SKU-TOP', visits: 900, conversion_percent: '3.20' }),
    sampleItem({ sku: 'SKU-LOW', visits: 120, conversion_percent: '5.50' }),
    sampleItem({ sku: 'SKU-NO-VISITS', visits: null, conversion_percent: null }),
  ]
  const option = skuConversionLollipopOption(items, 'BRL')
  const yAxis = option.yAxis as { data: string[] }
  expect(yAxis.data).toEqual(['SKU-TOP', 'SKU-LOW'])
})

test('skuContributionTreemapOption and skuInvestmentVsRevenueOption include clickable sku metadata', () => {
  const items = [sampleItem({ sku: 'SKU-CLICK' })]
  const treemap = skuContributionTreemapOption(items, 'BRL')
  const treemapSeries = (treemap.series as Array<{ data: Array<{ sku: string }> }>)[0]
  expect(treemapSeries.data[0].sku).toBe('SKU-CLICK')

  const investOpt = skuInvestmentVsRevenueOption(items, 'BRL')
  const scatterSeries = investOpt.series as Array<{ data: Array<{ sku?: string }> }>
  expect(scatterSeries.some((s) => s.data.some((d) => d.sku === 'SKU-CLICK'))).toBe(true)
})

test('summarizeSkuStory identifies bottleneck SKU above capacity and conversion drop', () => {
  const bad = sampleItem({
    sku: 'SKU-DRAIN',
    spend_above_break_even: '120.00',
    visits: 300,
    conversion_delta_pp: '-1.40',
  })
  const summary = summarizeSkuStory([bad], sampleTotals, 'BRL')
  expect(summary.profitFinding).toMatch(/SKU-DRAIN/)
  expect(summary.profitActionSku).toBe('SKU-DRAIN')
  expect(summary.flowFinding).toMatch(/300 visitas/)
})
