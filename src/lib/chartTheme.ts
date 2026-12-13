/**
 * Cores e tema dos gráficos (ECharts).
 *
 * O ECharts desenha em canvas e não lê variáveis CSS, então os valores precisam existir aqui. Eles são
 * ESPELHOS de `design-system/tokens.css`: `chartTheme.test.ts` lê o CSS e reprova qualquer divergência.
 * Para mudar a identidade visual, mude o token e o espelho (o teste diz o que falta).
 *
 * Uso nas telas: `import { C } from '…/lib/chartTheme'` e `color: C.blue`. Nunca escreva hex à mão em
 * opção de gráfico; o tema já cuida de fonte, eixos, grade, legenda e tooltip.
 */

/** Espelho dos tokens: chave -> [nome do token em tokens.css, valor]. */
export const CHART_TOKENS = {
  white: ['--ds-n-0', '#ffffff'],
  n100: ['--ds-n-100', '#eef2f7'],
  n150: ['--ds-n-150', '#e6ebf2'],
  n200: ['--ds-n-200', '#dde3ec'],
  n300: ['--ds-n-300', '#c5cedb'],
  n400: ['--ds-n-400', '#94a3b8'],
  n500: ['--ds-n-500', '#5b6b82'],
  n600: ['--ds-n-600', '#475569'],
  n700: ['--ds-n-700', '#334155'],
  n800: ['--ds-n-800', '#1e293b'],
  n900: ['--ds-n-900', '#0f172a'],
  blue: ['--ds-blue-600', '#2563eb'],
  blueSoft: ['--ds-blue-200', '#bfdbfe'],
  green: ['--ds-green-500', '#22c55e'],
  greenStrong: ['--ds-green-700', '#15803d'],
  amber: ['--ds-amber-500', '#f59e0b'],
  amberStrong: ['--ds-amber-700', '#b45309'],
  red: ['--ds-red-500', '#ef4444'],
  redStrong: ['--ds-red-700', '#b91c1c'],
  violet: ['--ds-violet-500', '#8b5cf6'],
  teal: ['--ds-teal-500', '#14b8a6'],
  lime: ['--ds-lime-500', '#84cc16'],
  limeStrong: ['--ds-lime-600', '#65a30d'],
  limeSoft: ['--ds-lime-200', '#d9f99d'],
} as const satisfies Record<string, readonly [string, string]>

type ChartColors = { [K in keyof typeof CHART_TOKENS]: (typeof CHART_TOKENS)[K][1] }

export const C = Object.fromEntries(
  Object.entries(CHART_TOKENS).map(([key, [, value]]) => [key, value]),
) as ChartColors

/**
 * Cor do tema com transparência, para bandas e áreas. O canvas não aceita `color-mix()` nem variável CSS, então a
 * conversão é feita aqui, a partir de um espelho `#rrggbb` (nunca escreva `rgba(...)` à mão numa tela).
 */
export function alpha(color: string, opacity: number): string {
  const value = Number.parseInt(color.slice(1), 16)
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${opacity})`
}

/** Paleta categórica (séries sem cor explícita): sete matizes que se distinguem entre si e do cinza. */
export const SERIES = [C.blue, C.green, C.amber, C.violet, C.teal, C.red, C.n500] as const

const FONT = '"Inter Variable", Inter, ui-sans-serif, -apple-system, "Segoe UI", sans-serif'

/**
 * Tema aplicado a todo gráfico pelo componente `Chart`. Define só aparência (fonte, cor, traço): nada que
 * mude a geometria (grid, tamanhos), para não deslocar gráficos já ajustados. Opção explícita da tela vence.
 */
export const dashTheme = {
  color: [...SERIES],
  backgroundColor: 'transparent',
  textStyle: { fontFamily: FONT, color: C.n600, fontSize: 12 },
  title: { textStyle: { color: C.n900, fontFamily: FONT, fontWeight: 600 }, subtextStyle: { color: C.n500, fontFamily: FONT } },
  legend: { icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: C.n600, fontFamily: FONT, fontSize: 12 } },
  tooltip: {
    backgroundColor: C.n900,
    borderWidth: 0,
    padding: [8, 12],
    textStyle: { color: C.white, fontFamily: FONT, fontSize: 12 },
    extraCssText: 'border-radius:10px;box-shadow:0 8px 24px rgba(15,23,42,.25);',
  },
  categoryAxis: {
    axisLine: { lineStyle: { color: C.n200 } },
    axisTick: { show: false },
    axisLabel: { color: C.n500, fontSize: 12 },
    splitLine: { show: false },
  },
  valueAxis: {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: C.n500, fontSize: 12 },
    splitLine: { lineStyle: { color: C.n150 } },
  },
  logAxis: { splitLine: { lineStyle: { color: C.n150 } } },
  timeAxis: { splitLine: { lineStyle: { color: C.n150 } } },
  line: { lineStyle: { width: 2.5 }, symbolSize: 6 },
} as const
