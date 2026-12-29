import { describe, expect, it } from 'vitest'
import { navAreas } from './navigation'
import { BASE_LABEL, screenGuide, screensUsing, type Base } from './screenGuide'

describe('guia das telas', () => {
  it('todo guia é de uma aba que existe e aponta só bases conhecidas', () => {
    const views = new Set(navAreas.flatMap((a) => a.tabs).map((t) => t.view as string))
    expect(Object.keys(screenGuide).filter((v) => !views.has(v))).toEqual([])
    for (const [view, g] of Object.entries(screenGuide)) {
      const bases = [...g.needs, ...Object.keys(g.adds)]
      expect(bases.filter((b) => !(b in BASE_LABEL)), view).toEqual([])
      expect(new Set(bases).size, view).toBe(bases.length)
      expect(g.question.endsWith('?'), view).toBe(true)
    }
  })

  it('Vendas com problemas nunca é base obrigatória: nem sempre é importada', () => {
    expect(Object.entries(screenGuide).filter(([, g]) => g.needs.includes('ml_sale_problems')).map(([v]) => v)).toEqual([])
  })

  it('toda base importável é usada por alguma tela', () => {
    expect((Object.keys(BASE_LABEL) as Base[]).filter((b) => screensUsing(b).length === 0)).toEqual([])
  })
})
