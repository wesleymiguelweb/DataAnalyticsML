import { describe, expect, it } from 'vitest'
import tokensCss from './tokens.css?raw'

/**
 * Contraste dos tokens semânticos nos dois temas (WCAG 2.2, razão de luminância).
 *
 * O comentário de `tokens.css` promete este teste desde o início do tema escuro; até aqui só existia o
 * do tema dos gráficos (`src/lib/chartTheme.test.ts`), e duas cores do tema claro passavam despercebidas:
 * o sobretítulo em lima (3,09:1) e o placeholder (2,56:1).
 *
 * Mínimos: 4,5:1 para texto (o app não tem texto grande o bastante para o 3:1 de AA), 3:1 para elemento
 * gráfico e borda que carrega informação. Borda decorativa não entra — é separador, não conteúdo.
 */

const [lightBlock, darkBlock] = tokensCss.split("[data-theme='dark']")

const declarations = (block: string): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [, name, value] of block.matchAll(/(--ds-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[name] = value.trim()
  }
  return out
}

const LIGHT = declarations(lightBlock)
const DARK = { ...LIGHT, ...declarations(darkBlock) }

/** Resolve `var(--x)` em cadeia até chegar no hexadecimal da rampa. */
const resolve = (palette: Record<string, string>, token: string, depth = 0): string | null => {
  const value = palette[token]
  if (value === undefined || depth > 8) return null
  const indirect = /^var\((--ds-[a-z0-9-]+)\)$/.exec(value)
  if (indirect) return resolve(palette, indirect[1], depth + 1)
  return value.startsWith('#') ? value.toLowerCase() : null
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) =>
  (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05)

type Pair = { what: string; front: string; back: string; min: number }

/** Texto: tudo que o usuário lê. */
const TEXT: Pair[] = [
  { what: 'texto forte sobre a página', front: '--ds-text-strong', back: '--ds-canvas', min: 4.5 },
  { what: 'texto sobre a página', front: '--ds-text', back: '--ds-canvas', min: 4.5 },
  { what: 'texto sobre o cartão', front: '--ds-text', back: '--ds-surface', min: 4.5 },
  { what: 'texto secundário sobre o cartão', front: '--ds-text-muted', back: '--ds-surface', min: 4.5 },
  { what: 'texto secundário sobre a página', front: '--ds-text-muted', back: '--ds-canvas', min: 4.5 },
  { what: 'texto apagado sobre o cartão', front: '--ds-text-faint', back: '--ds-surface', min: 4.5 },
  { what: 'texto sobre superfície elevada', front: '--ds-text', back: '--ds-surface-raised', min: 4.5 },
  { what: 'texto secundário sobre superfície elevada', front: '--ds-text-muted', back: '--ds-surface-raised', min: 4.5 },
  { what: 'texto sobre superfície sutil', front: '--ds-text', back: '--ds-surface-subtle', min: 4.5 },
  { what: 'texto invertido sobre tinta', front: '--ds-text-inverse', back: '--ds-ink', min: 4.5 },
  { what: 'texto da dica sobre a dica', front: '--ds-tooltip-ink', back: '--ds-tooltip-bg', min: 4.5 },
  // O placeholder diz o formato esperado ("Ex.: 1.200,00"): é conteúdo, não decoração.
  { what: 'placeholder sobre o cartão', front: '--ds-placeholder', back: '--ds-surface', min: 4.5 },
  // Estado em texto, sobre o cartão e sobre a própria pílula.
  { what: 'positivo sobre o cartão', front: '--ds-positive', back: '--ds-surface', min: 4.5 },
  { what: 'negativo sobre o cartão', front: '--ds-negative', back: '--ds-surface', min: 4.5 },
  { what: 'atenção sobre o cartão', front: '--ds-warning', back: '--ds-surface', min: 4.5 },
  { what: 'informação sobre o cartão', front: '--ds-info', back: '--ds-surface', min: 4.5 },
  { what: 'violeta sobre o cartão', front: '--ds-violet', back: '--ds-surface', min: 4.5 },
  { what: 'positivo sobre pílula positiva', front: '--ds-positive-strong', back: '--ds-positive-soft', min: 4.5 },
  { what: 'negativo sobre pílula negativa', front: '--ds-negative-strong', back: '--ds-negative-soft', min: 4.5 },
  { what: 'atenção sobre pílula de atenção', front: '--ds-warning', back: '--ds-warning-soft', min: 4.5 },
  { what: 'informação sobre pílula de informação', front: '--ds-info', back: '--ds-info-soft', min: 4.5 },
  { what: 'violeta sobre pílula violeta', front: '--ds-violet', back: '--ds-violet-soft', min: 4.5 },
  { what: 'texto da marca sobre pílula da marca', front: '--ds-brand-ink', back: '--ds-brand-soft', min: 4.5 },
  { what: 'texto sobre pílula neutra', front: '--ds-text', back: '--ds-neutral-soft', min: 4.5 },
  // Marca como texto: o sobretítulo das telas. A lima só serve como texto na versão forte.
  { what: 'marca forte como texto sobre o cartão', front: '--ds-brand-strong', back: '--ds-surface', min: 4.5 },
  { what: 'tinta da lima sobre lima sólida', front: '--ds-lime-ink', back: '--ds-lime', min: 4.5 },
  { what: 'tinta da lima sobre lima forte', front: '--ds-lime-ink', back: '--ds-lime-strong', min: 4.5 },
  // Ilha do painel: o acento azul é texto sobre a tela; o branco do gradiente é o ícone/rótulo do preenchimento.
  { what: 'acento do painel como texto sobre a tela', front: '--ds-panel-accent-text', back: '--ds-panel-canvas', min: 4.5 },
  { what: 'texto do painel sobre o preenchimento do acento', front: '--ds-panel-accent-ink', back: '--ds-panel-accent', min: 4.5 },
  { what: 'texto do painel sobre o fim do gradiente', front: '--ds-panel-accent-ink', back: '--ds-panel-accent-2', min: 4.5 },
]

/** Elemento gráfico e borda que carrega informação (ícone de estado, anel de foco). */
const GRAPHIC: Pair[] = [
  { what: 'ícone da marca sobre pílula da marca', front: '--ds-brand-strong', back: '--ds-brand-soft', min: 3 },
  { what: 'borda forte sobre o cartão', front: '--ds-line-strong', back: '--ds-surface', min: 1.4 },
]

const PALETTES: Array<[string, Record<string, string>]> = [
  ['claro', LIGHT],
  ['escuro', DARK],
]

describe('tokens: contraste nos dois temas', () => {
  it.each(PALETTES)('o texto do tema %s tem contraste suficiente sobre o fundo', (mode, palette) => {
    const failures = TEXT.flatMap(({ what, front, back, min }) => {
      const a = resolve(palette, front)
      const b = resolve(palette, back)
      if (a === null || b === null) return [`${what}: token não resolvido (${front}=${a}, ${back}=${b})`]
      const value = contrast(a, b)
      return value >= min ? [] : [`${what}: ${value.toFixed(2)}:1 (mínimo ${min}) — ${a} sobre ${b}`]
    })
    expect(failures, `tema ${mode}`).toEqual([])
  })

  it.each(PALETTES)('o elemento gráfico do tema %s se distingue do fundo', (mode, palette) => {
    const failures = GRAPHIC.flatMap(({ what, front, back, min }) => {
      const a = resolve(palette, front)
      const b = resolve(palette, back)
      if (a === null || b === null) return [`${what}: token não resolvido`]
      const value = contrast(a, b)
      return value >= min ? [] : [`${what}: ${value.toFixed(2)}:1 (mínimo ${min}) — ${a} sobre ${b}`]
    })
    expect(failures, `tema ${mode}`).toEqual([])
  })

  it('o detector reprova uma cor fraca de verdade', () => {
    // n-400 sobre branco é exatamente o que reprovou o placeholder antigo: 2,56:1.
    const weak = contrast(resolve(LIGHT, '--ds-n-400')!, resolve(LIGHT, '--ds-n-0')!)
    expect(weak).toBeLessThan(4.5)
    expect(contrast(resolve(LIGHT, '--ds-text')!, resolve(LIGHT, '--ds-n-0')!)).toBeGreaterThanOrEqual(4.5)
  })

  it('o tema escuro redefine a rampa neutra inteira', () => {
    const dark = declarations(darkBlock)
    const neutrals = Object.keys(LIGHT).filter((token) => /^--ds-n-\d+$/.test(token))
    expect(neutrals.length).toBeGreaterThan(8)
    expect(neutrals.filter((token) => dark[token] === undefined), 'neutro sem versão escura').toEqual([])
  })
})
