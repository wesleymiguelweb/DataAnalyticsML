import { describe, expect, it } from 'vitest'
import { buildOption } from './visualOption'
import type { AnalysisVisual } from './schema'

function visual(partial: Partial<AnalysisVisual>): AnalysisVisual {
  return {
    visual_id: 'v-teste',
    kind: 'bar',
    title: 'Teste',
    headline: null,
    reading: 'Leitura.',
    action: null,
    guide: { when_to_use: 'x', example: 'y', avoid: 'z' },
    status: 'ok',
    reason: null,
    unit: 'currency',
    x_field: 'label',
    series: [{ key: 'value', label: 'Valor' }],
    data: [],
    summary: {},
    ...partial,
  } as AnalysisVisual
}

type SeriesShape = { type?: string; radius?: unknown; data?: unknown; links?: unknown }

function firstSeries(option: ReturnType<typeof buildOption>): SeriesShape {
  const series = (option as unknown as { series?: SeriesShape[] } | null)?.series
  return series?.[0] ?? {}
}

describe('VisualCard kind dinâmicos (datavizproject)', () => {
  it('part_to_whole com poucas partes vira donut e ignora nulo sem virar zero', () => {
    const option = buildOption(
      visual({
        kind: 'part_to_whole',
        data: [
          { label: 'Válidas', value: '1500.00', share_percent: '75.00' },
          { label: 'Canceladas', value: '300.00' },
          { label: 'Devolvidas', value: '200.00' },
          { label: 'Sem valor', value: null },
        ],
      }),
      'BRL',
    )
    const series = firstSeries(option)
    expect(series.type).toBe('pie')
    expect(Array.isArray(series.radius)).toBe(true)
    expect((series.data as Array<{ name: string }>).map((d) => d.name)).toEqual([
      'Válidas',
      'Canceladas',
      'Devolvidas',
    ])
  })

  it('part_to_whole com muitas partes vira treemap', () => {
    const data = Array.from({ length: 8 }, (_, i) => ({ label: `Parte ${i + 1}`, value: 100 - i * 10 }))
    const series = firstSeries(buildOption(visual({ kind: 'part_to_whole', data }), 'BRL'))
    expect(series.type).toBe('treemap')
    expect((series.data as unknown[]).length).toBe(8)
  })

  it('part_to_whole com parte negativa não desenha (não é parte de um todo)', () => {
    const option = buildOption(
      visual({ kind: 'part_to_whole', data: [{ label: 'A', value: 10 }, { label: 'B', value: -5 }] }),
      'BRL',
    )
    expect(option).toBeNull()
  })

  it('pareto fica em um eixo só, com o acumulado escrito em cada barra', () => {
    const option = buildOption(visual({ kind: 'pareto', data: [{ label: 'A', value: '300', cumulative_percent: '60' }, { label: 'B', value: null, cumulative_percent: null }] }), 'BRL')
    const series = firstSeries(option) as unknown as { data: unknown[]; label: { formatter: (p: { dataIndex: number }) => string } }
    expect(series.data).toEqual([300, null])
    expect(series.label.formatter({ dataIndex: 0 })).toContain('até aqui 60%')
    expect(series.label.formatter({ dataIndex: 1 })).toBe('')
    expect(Array.isArray((option as { yAxis?: unknown }).yAxis)).toBe(false)
  })

  it('sankey monta nós únicos e só links com fluxo positivo', () => {
    const option = buildOption(
      visual({
        kind: 'sankey',
        unit: 'count',
        data: [
          { source: 'Impressões', target: 'Cliques', value: 120 },
          { source: 'Cliques', target: 'Pedidos', value: 7 },
          { source: 'Cliques', target: 'Sem saída', value: 0 },
        ],
      }),
      'BRL',
    )
    const series = firstSeries(option)
    expect(series.type).toBe('sankey')
    expect((series.links as Array<{ value: number }>).map((l) => l.value)).toEqual([120, 7])
    expect((series.data as Array<{ name: string }>).map((n) => n.name)).toEqual([
      'Impressões',
      'Cliques',
      'Pedidos',
    ])
  })

  it('bullet desenha barra atual e marcador de meta por linha', () => {
    const option = buildOption(
      visual({
        kind: 'bullet',
        unit: 'percent',
        data: [
          { label: 'ACOS', value: '18.5', target: '12' },
          { label: 'Margem', value: '30', target: null },
        ],
      }),
      'BRL',
    )
    const all = (option as unknown as { series?: SeriesShape[] } | null)?.series ?? []
    expect(all.map((s) => s.type)).toEqual(['bar', 'scatter'])
    expect((all[1].data as Array<{ value: [number, number] }>)?.[0].value).toEqual([12, 0])
  })

  it('radar usa as séries declaradas como dimensões', () => {
    const option = buildOption(
      visual({
        kind: 'radar',
        unit: 'percent',
        series: [
          { key: 'ctr', label: 'CTR %' },
          { key: 'cvr', label: 'CVR %' },
        ],
        data: [
          { label: 'Campanha A', ctr: 2.1, cvr: 1.2 },
          { label: 'Campanha B', ctr: 1.4, cvr: 0.8 },
        ],
      }),
      'BRL',
    )
    const radar = (option as unknown as { radar?: { indicator?: Array<{ name: string; max: number }> } } | null)?.radar
    expect(radar?.indicator?.map((i) => i.name)).toEqual(['CTR %', 'CVR %'])
    expect(radar?.indicator?.[0].max).toBeCloseTo(2.1)
    expect(firstSeries(option).type).toBe('radar')
  })

  it('kind desconhecido continua sem gráfico (null), nunca inventa desenho', () => {
    expect(buildOption(visual({ kind: 'inexistente', data: [{ label: 'A', value: 1 }] }), 'BRL')).toBeNull()
  })
})
