/**
 * Cores e tema dos gráficos (ECharts), nos dois temas da interface.
 *
 * O ECharts desenha em canvas e não lê variável CSS, então os valores precisam existir aqui. Eles são
 * ESPELHOS de `design-system/tokens.css`: `chartTheme.test.ts` lê os dois blocos do CSS (claro e escuro) e
 * reprova qualquer divergência. Para mudar a identidade visual, mude o token e o espelho (o teste diz o que falta).
 *
 * Uso nas telas: `import { C } from '…/lib/chartTheme'` e `color: C.blue`. `C` acompanha o tema ativo (as
 * propriedades são getters), então a MESMA opção de gráfico sai clara ou escura conforme o tema. Nunca escreva
 * hex à mão numa opção de gráfico; para transparência use `alpha(C.cor, n)`.
 */

/** Chave -> nome do token em tokens.css. Uma só lista: os dois temas definem exatamente estas chaves. */
const TOKEN_OF = {
  white: '--ds-n-0',
  n100: '--ds-n-100',
  n150: '--ds-n-150',
  n200: '--ds-n-200',
  n300: '--ds-n-300',
  n400: '--ds-n-400',
  n500: '--ds-n-500',
  n600: '--ds-n-600',
  n700: '--ds-n-700',
  n800: '--ds-n-800',
  n900: '--ds-n-900',
  blue: '--ds-blue-600',
  blueSoft: '--ds-blue-200',
  green: '--ds-green-500',
  greenStrong: '--ds-green-700',
  amber: '--ds-amber-500',
  amberStrong: '--ds-amber-700',
  red: '--ds-red-500',
  redStrong: '--ds-red-700',
  violet: '--ds-violet-500',
  teal: '--ds-teal-500',
  lime: '--ds-lime-500',
  limeStrong: '--ds-lime-600',
  limeSoft: '--ds-lime-200',
  tooltipBg: '--ds-tooltip-bg',
  tooltipInk: '--ds-tooltip-ink',
} as const satisfies Record<string, `--ds-${string}`>

export type ChartColorKey = keyof typeof TOKEN_OF
export type ChartColors = Record<ChartColorKey, string>
export type ThemeMode = 'light' | 'dark'

/** Espelho do bloco `:root` de tokens.css. */
export const PALETTE_LIGHT: ChartColors = {
  white: '#ffffff',
  n100: '#eef2f7',
  n150: '#e6ebf2',
  n200: '#dde3ec',
  n300: '#c5cedb',
  n400: '#94a3b8',
  n500: '#5b6b82',
  n600: '#475569',
  n700: '#334155',
  n800: '#1e293b',
  n900: '#0f172a',
  blue: '#2563eb',
  blueSoft: '#bfdbfe',
  green: '#22c55e',
  greenStrong: '#15803d',
  amber: '#f59e0b',
  amberStrong: '#b45309',
  red: '#ef4444',
  redStrong: '#b91c1c',
  violet: '#8b5cf6',
  teal: '#14b8a6',
  lime: '#84cc16',
  limeStrong: '#65a30d',
  limeSoft: '#d9f99d',
  tooltipBg: '#0f172a',
  tooltipInk: '#f8fbff',
}

/** Espelho do bloco `[data-theme='dark']` de tokens.css. */
export const PALETTE_DARK: ChartColors = {
  white: '#121b30',
  n100: '#1b2843',
  n150: '#233152',
  n200: '#2c3d63',
  n300: '#3f5580',
  n400: '#7286aa',
  n500: '#a3b4d1',
  n600: '#bccae1',
  n700: '#d2dcee',
  n800: '#e7eefb',
  n900: '#f5f8ff',
  blue: '#7cb6ff',
  blueSoft: '#1c3b66',
  green: '#34d399',
  greenStrong: '#6ee7a8',
  amber: '#fbbf24',
  amberStrong: '#fcd34d',
  red: '#f87171',
  redStrong: '#fca5a5',
  violet: '#a78bfa',
  teal: '#2dd4bf',
  lime: '#bef264',
  limeStrong: '#a3e635',
  limeSoft: '#2a4411',
  tooltipBg: '#16203a',
  tooltipInk: '#f5f8ff',
}

export const PALETTES: Record<ThemeMode, ChartColors> = { light: PALETTE_LIGHT, dark: PALETTE_DARK }

/** Nome do token de cada chave, para o teste de espelho e para quem precisa citar o token na documentação. */
export const CHART_TOKENS = TOKEN_OF

let activeMode: ThemeMode = 'light'

/** Chamado pelo controle de tema (`lib/theme.ts`); nenhuma tela chama isto direto. */
export function setChartPalette(mode: ThemeMode): void {
  activeMode = mode
}

export function chartPaletteMode(): ThemeMode {
  return activeMode
}

/**
 * Cores do gráfico no tema ativo. São getters: `C.blue` lido durante a renderização já devolve a cor do tema
 * atual, então trocar de tema e remontar o gráfico basta — nenhuma tela precisa saber qual tema está ligado.
 */
export const C = {} as ChartColors
for (const key of Object.keys(TOKEN_OF) as ChartColorKey[]) {
  Object.defineProperty(C, key, { get: () => PALETTES[activeMode][key], enumerable: true })
}

/**
 * Cor do tema com transparência, para bandas e áreas. O canvas não aceita `color-mix()` nem variável CSS, então a
 * conversão é feita aqui, a partir de um espelho `#rrggbb` (nunca escreva `rgba(...)` à mão numa tela).
 */
export function alpha(color: string, opacity: number): string {
  const value = Number.parseInt(color.slice(1), 16)
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${opacity})`
}

/** Paleta categórica (séries sem cor explícita): sete matizes que se distinguem entre si e do cinza. */
export function seriesOf(mode: ThemeMode = activeMode): string[] {
  const p = PALETTES[mode]
  return [p.blue, p.green, p.amber, p.violet, p.teal, p.red, p.n500]
}

export const SERIES = seriesOf('light')

const FONT = '"Inter Variable", Inter, ui-sans-serif, -apple-system, "Segoe UI", sans-serif'

/**
 * Tema aplicado a todo gráfico pelo componente `Chart`. Define só aparência (fonte, cor, traço): nada que
 * mude a geometria (grid, tamanhos), para não deslocar gráficos já ajustados. Opção explícita da tela vence.
 */
export function dashTheme(mode: ThemeMode = activeMode) {
  const p = PALETTES[mode]
  const grid = mode === 'dark' ? p.n150 : p.n150
  return {
    color: seriesOf(mode),
    backgroundColor: 'transparent',
    textStyle: { fontFamily: FONT, color: p.n600, fontSize: 12 },
    title: {
      textStyle: { color: p.n900, fontFamily: FONT, fontWeight: 600 },
      subtextStyle: { color: p.n500, fontFamily: FONT },
    },
    legend: {
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: p.n600, fontFamily: FONT, fontSize: 12 },
    },
    tooltip: {
      backgroundColor: p.tooltipBg,
      borderWidth: 0,
      padding: [8, 12],
      textStyle: { color: p.tooltipInk, fontFamily: FONT, fontSize: 12 },
      extraCssText:
        mode === 'dark'
          ? 'border-radius:10px;box-shadow:0 10px 30px rgba(2,6,16,.7);border:1px solid rgba(148,178,255,.14);'
          : 'border-radius:10px;box-shadow:0 8px 24px rgba(15,23,42,.25);',
    },
    categoryAxis: {
      axisLine: { lineStyle: { color: p.n200 } },
      axisTick: { show: false },
      axisLabel: { color: p.n500, fontSize: 12 },
      splitLine: { show: false },
    },
    valueAxis: {
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: p.n500, fontSize: 12 },
      splitLine: { lineStyle: { color: grid } },
    },
    logAxis: { splitLine: { lineStyle: { color: grid } } },
    timeAxis: { splitLine: { lineStyle: { color: grid } } },
    line: { lineStyle: { width: 2.5 }, symbolSize: 6 },
  } as const
}
