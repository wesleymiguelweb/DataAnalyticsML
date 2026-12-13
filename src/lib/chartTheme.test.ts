import { describe, expect, it } from 'vitest'
import tokensCss from '../design-system/tokens.css?raw'
import {
  C,
  CHART_TOKENS,
  PALETTES,
  PALETTE_DARK,
  PALETTE_LIGHT,
  alpha,
  chartPaletteMode,
  dashTheme,
  seriesOf,
  setChartPalette,
  type ChartColorKey,
  type ThemeMode,
} from './chartTheme'

/** Os dois blocos de tokens.css: `:root` (claro) e `[data-theme='dark']` (escuro). */
const [lightBlock, darkBlock] = tokensCss.split("[data-theme='dark']")

const tokenValue = (block: string, token: string): string | undefined =>
  new RegExp(`${token}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(block)?.[1].toLowerCase()

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) =>
  (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05)

const keys = Object.keys(CHART_TOKENS) as ChartColorKey[]
const blocks: Record<ThemeMode, string> = { light: lightBlock, dark: darkBlock }

describe('chartTheme', () => {
  it.each(['light', 'dark'] as ThemeMode[])('a paleta %s espelha tokens.css', (mode) => {
    const divergences = keys
      .map((key) => ({ key, token: CHART_TOKENS[key], css: tokenValue(blocks[mode], CHART_TOKENS[key]), js: PALETTES[mode][key] }))
      .filter((row) => row.css !== row.js.toLowerCase())
    expect(divergences, `tokens fora do espelho (${mode})`).toEqual([])
  })

  it('o tema escuro define todas as cores, e nenhuma é igual à do tema claro por engano', () => {
    expect(Object.keys(PALETTE_DARK).sort()).toEqual(Object.keys(PALETTE_LIGHT).sort())
    const iguais = keys.filter((key) => PALETTE_DARK[key] === PALETTE_LIGHT[key])
    expect(iguais, 'cores idênticas nos dois temas: o escuro esqueceu de redefinir?').toEqual([])
  })

  it('o texto do gráfico tem contraste mínimo de 4,5:1 sobre o fundo de cada tema', () => {
    // n500 é o rótulo de eixo; n600 o texto base; o fundo é o painel (n-0 de cada tema).
    for (const mode of ['light', 'dark'] as ThemeMode[]) {
      const p = PALETTES[mode]
      expect(contrast(p.n500, p.white), `${mode}: rótulo de eixo`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(p.n600, p.white), `${mode}: texto do gráfico`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(p.tooltipInk, p.tooltipBg), `${mode}: texto da dica`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('a paleta categórica tem sete cores distintas em cada tema', () => {
    for (const mode of ['light', 'dark'] as ThemeMode[]) {
      const series = seriesOf(mode)
      expect(new Set(series).size, `${mode}`).toBe(series.length)
      expect(dashTheme(mode).color).toHaveLength(series.length)
    }
  })

  it('o tema não escreve nada abaixo de 12px', () => {
    for (const mode of ['light', 'dark'] as ThemeMode[]) {
      const sizes = JSON.stringify(dashTheme(mode)).match(/"fontSize":(\d+)/g) ?? []
      expect(sizes.length).toBeGreaterThan(0)
      for (const size of sizes) expect(Number(size.split(':')[1])).toBeGreaterThanOrEqual(12)
    }
  })

  it('C acompanha o tema ativo: a mesma opção de gráfico sai clara ou escura', () => {
    expect(chartPaletteMode()).toBe('light')
    expect(C.blue).toBe(PALETTE_LIGHT.blue)
    try {
      setChartPalette('dark')
      expect(C.blue).toBe(PALETTE_DARK.blue)
      expect(C.n900).toBe(PALETTE_DARK.n900)
      expect(Object.keys(C).sort()).toEqual(keys.sort()) // continua enumerável (Object.entries funciona)
    } finally {
      setChartPalette('light')
    }
    expect(C.blue).toBe(PALETTE_LIGHT.blue)
  })

  it('alpha() converte uma cor do tema em rgba sem mudar o matiz', () => {
    expect(alpha(C.white, 0.5)).toBe('rgba(255, 255, 255, 0.5)')
    expect(alpha('#2563eb', 0.08)).toBe('rgba(37, 99, 235, 0.08)')
  })
})
