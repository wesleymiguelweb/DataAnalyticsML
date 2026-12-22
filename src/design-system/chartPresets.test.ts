import { expect, test } from 'vitest'
import { buildAdsFunnelOption, buildInvestVsBillingOption } from './chartPresets'

test('buildAdsFunnelOption builds descending funnel stages and drops empty stages', () => {
  const opt = buildAdsFunnelOption({
    stages: [
      { label: 'Impressões', value: 12000 },
      { label: 'Cliques', value: 480, rateLabel: 'CTR', rateValue: '4,00%' },
      { label: 'Pedidos', value: 0 },
    ],
  })
  const series = (opt.series as Array<{ type: string; data: Array<{ name: string; value: number }> }>)[0]
  expect(series.type).toBe('funnel')
  expect(series.data).toHaveLength(2)
  expect(series.data[0].name).toBe('Impressões')
  expect(series.data[1].value).toBe(480)
})

test('buildInvestVsBillingOption builds bar + ROAS line when ROAS is present', () => {
  const opt = buildInvestVsBillingOption({
    points: [
      { label: 'Sem 1', spend: 500, revenue: 2500, roas: 5.0, clicks: 300, impressions: 10000 },
      { label: 'Sem 2', spend: 700, revenue: 2800, roas: 4.0, clicks: 350, impressions: 12000 },
    ],
  })
  const series = opt.series as Array<{ name: string; type: string }>
  expect(series).toHaveLength(3)
  expect(series[2].type).toBe('line')
  expect(series[2].name).toBe('ROAS')
})
