import { describe, expect, it } from 'vitest'
import fixture from './fixtures/panel.json'
import { factorsOption, paretoOption, profilesOption, termsOption } from './charts'
import { intelligenceSchema, isPanel, parseWith, type Panel } from './schema'

const parsed = parseWith(intelligenceSchema, fixture.panel, 'o painel')
if (!isPanel(parsed)) throw new Error('o fixture precisa ser um painel com dados')
const PANEL: Panel = parsed

type Series = Array<{ name?: string; type?: string; data?: unknown[]; markLine?: unknown }>
const series = (option: object) => (option as { series: Series }).series
const tooltip = (option: object, input: unknown) => ((option as { tooltip: { formatter: (i: unknown) => string } }).tooltip.formatter(input))

describe('opções dos gráficos (funções puras: o gráfico só desenha o que o servidor calculou)', () => {
  it('concentração: receita e gasto acumulados contra a linha de "todos iguais", partindo do zero', () => {
    const curve = PANEL.concentration.curve!
    const option = paretoOption(curve)
    expect(series(option).map((s) => s.name)).toEqual(['Receita acumulada', 'Gasto acumulado', 'Se todos fossem iguais'])
    expect(series(option)[0].data![0]).toEqual([0, 0])
    expect(series(option)[0].data).toHaveLength(curve.length + 1)
    const point = curve[Math.floor(curve.length / 2)]
    const text = tooltip(option, { value: [point.ads_pct, point.revenue_pct] })
    expect(text).toContain(`${point.revenue_pct.toFixed(1).replace('.', ',')}% da receita`)
    expect(text).toContain(`${point.spend_pct.toFixed(1).replace('.', ',')}% do gasto`)
    expect(tooltip(option, { value: [-1, 0] })).toBe('')                                  // ponto fora da curva não inventa texto
  })

  it('efeitos no ROAS: três peças por campanha, com os mesmos números da tabela', () => {
    const option = factorsOption(PANEL.campaigns)
    expect(series(option).map((s) => s.name)).toEqual(['Conversão do clique', 'Ticket de Ads', 'Custo por clique'])
    const withFactors = PANEL.campaigns.filter((c) => c.factors)
    expect(series(option)[0].data).toEqual(withFactors.map((c) => c.factors!.effects_percent.cvr))
    expect(series(option)[2].data).toEqual(withFactors.map((c) => c.factors!.effects_percent.cpc))
  })

  it('nome de campanha com HTML não chega ao tooltip como HTML', () => {
    const hostile = PANEL.campaigns.map((c, i) => (i === 0 ? { ...c, campaign: '<img src=x onerror=alert(1)>' } : c))
    const text = tooltip(factorsOption(hostile), [{ dataIndex: 0 }])
    expect(text).not.toContain('<img')
    expect(text).toContain('&lt;img')
  })

  it('perfis: uma série por perfil com nome único, só com anúncios que têm gasto e retorno', () => {
    const option = profilesOption(PANEL.profiles)
    const names = series(option).map((s) => s.name)
    expect(names).toEqual(PANEL.profiles.groups!.map((g) => g.label))
    expect(new Set(names).size).toBe(names.length)
    const plotted = series(option).flatMap((s) => s.data as Array<{ value: [number, number] }>)
    expect(plotted.length).toBeGreaterThan(0)
    expect(plotted.every((p) => p.value[0] > 0 && p.value[1] > 0)).toBe(true)              // escala log: nada de zero
    const none = profilesOption({ ...PANEL.profiles, points: PANEL.profiles.points!.map((p) => ({ ...p, roas: null })) })
    expect(series(none).every((s) => (s.data as unknown[]).length === 0)).toBe(true)         // sem retorno, sem ponto (não vira zero)
  })

  it('termos: cor pelo sinal contra a conta e linha de referência só quando a conta tem ROAS', () => {
    const items = PANEL.terms.items
    const option = termsOption(items, PANEL.totals.roas)
    const bar = series(option)[0]
    expect(bar.data).toHaveLength(Math.min(14, items.filter((i) => i.roas != null).length))
    expect(bar.markLine).toBeDefined()
    expect(series(termsOption(items, null))[0].markLine).toBeUndefined()
    const withoutRoas = termsOption(items.map((i) => ({ ...i, roas: null })), PANEL.totals.roas)
    expect(series(withoutRoas)[0].data).toEqual([])
  })
})
