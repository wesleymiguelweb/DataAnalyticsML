import { describe, expect, it } from 'vitest'
import tokensCss from '../design-system/tokens.css?raw'
import { C, CHART_TOKENS, SERIES, alpha, dashTheme } from './chartTheme'

const tokenValue = (name: string): string | undefined =>
  new RegExp(`${name.replace(/[-]/g, '\\-')}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(tokensCss)?.[1].toLowerCase()

describe('chartTheme', () => {
  it.each(Object.entries(CHART_TOKENS))('a cor %s espelha o token do CSS', (key, [token, value]) => {
    expect(tokenValue(token), `${key}: o token ${token} não existe (ou não é #rrggbb) em tokens.css`).toBe(value)
  })

  it('alpha() converte uma cor do tema em rgba sem mudar o matiz', () => {
    expect(alpha(C.white, 0.5)).toBe('rgba(255, 255, 255, 0.5)')
    expect(alpha(C.n900, 0.94)).toBe('rgba(15, 23, 42, 0.94)')
    expect(alpha('#2563eb', 0.08)).toBe('rgba(37, 99, 235, 0.08)')
  })

  it('a paleta categórica tem sete cores distintas', () => {
    expect(new Set(SERIES).size).toBe(SERIES.length)
    expect(dashTheme.color).toHaveLength(SERIES.length)
  })

  it('o tema não escreve nada abaixo de 12px', () => {
    const sizes = JSON.stringify(dashTheme).match(/"fontSize":(\d+)/g) ?? []
    expect(sizes.length).toBeGreaterThan(0)
    for (const size of sizes) expect(Number(size.split(':')[1])).toBeGreaterThanOrEqual(12)
  })

  it('o tooltip e o texto principal têm contraste mínimo de 4,5:1', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
    expect(ratio(C.white, C.n900)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(C.n500, C.white)).toBeGreaterThanOrEqual(4.5)
  })
})
