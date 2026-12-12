import { describe, expect, it } from 'vitest'
import fixture from './fixtures/panel.json'
import { adsPageSchema, intelligenceSchema, isPanel, parseWith } from './schema'

/**
 * `fixtures/panel.json` é a resposta real da API para dados sintéticos (gerada e mantida por
 * tests/test_ads_intelligence_api.py). Aqui a tela prova que entende cada campo dela.
 */
describe('contrato da inteligência de anúncios', () => {
  it('o painel devolvido pela API passa no schema e traz todos os blocos', () => {
    const panel = parseWith(intelligenceSchema, fixture.panel, 'o painel')
    expect(isPanel(panel)).toBe(true)
    if (!isPanel(panel)) return
    expect(panel.totals.ads).toBe(panel.ads_total)
    expect(panel.campaigns.map((c) => c.campaign).sort()).toEqual(['A', 'B', 'C'])
    const spends = panel.campaigns.map((c) => Number(c.spend))
    expect(spends).toEqual([...spends].sort((a, b) => b - a))             // campanhas por gasto, do maior para o menor
    expect(panel.profiles.status).toBe('ok')
    expect(panel.terms.status).toBe('ok')
    expect(panel.verdicts.reduce((sum, v) => sum + v.rows, 0)).toBe(panel.totals.rows)
    expect(panel.coverage.map((c) => c.type)).toContain('preditiva')
  })

  it('a conferência com o relatório de campanha traz os totais, as diferenças e as campanhas de um lado só', () => {
    const panel = parseWith(intelligenceSchema, fixture.panel, 'o painel')
    if (!isPanel(panel)) throw new Error('painel esperado')
    const check = panel.reconciliation
    expect(check.status).toBe('diverge')
    expect(check.campaigns_only_in_ads).toEqual(['C'])
    expect(check.spend?.gap_pct).not.toBeNull()
    expect(check.largest_gaps?.length).toBeGreaterThan(0)
    expect(check.message).toContain('Os arquivos não dizem o motivo')
  })

  it('cada página da tabela passa no schema, com o envelope de paginação', () => {
    for (const page of [fixture.page, fixture.highlights_page]) {
      const parsed = parseWith(adsPageSchema, page, 'a página de anúncios')
      expect(parsed.items.length).toBeGreaterThan(0)
      expect(parsed.filtered_total).toBeLessThanOrEqual(parsed.total)
      expect(parsed.tie_breaker).toBe('key')
    }
    const highlights = parseWith(adsPageSchema, fixture.highlights_page, 'a página de anúncios')
    expect(highlights.items.every((row) => row.highlight)).toBe(true)
  })

  it('formato inesperado vira mensagem em português que aponta o campo', () => {
    const broken = { ...fixture.panel, totals: { ...fixture.panel.totals, spend: 12 } }
    expect(() => parseWith(intelligenceSchema, broken, 'o painel')).toThrow(/formato inesperado \(campo totals\.spend/)
  })

  it('o estado vazio (sem relatório) também é aceito', () => {
    const empty = parseWith(intelligenceSchema, { status: 'sem_dados', version: '1', periods: [], ads: [], coverage: [], how_to_read: [] }, 'o painel')
    expect(isPanel(empty)).toBe(false)
  })
})
