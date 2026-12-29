/**
 * Regras de desenho que valem para todo gráfico, aplicadas pelo `Chart` antes de o ECharts receber a opção.
 *  - Nunca dois eixos Y no mesmo quadro: a escala de cada lado é arbitrária e sugere uma relação que os dados não
 *    provam. Série com `yAxisIndex: 1` desce para um quadro próprio, com o mesmo eixo X.
 *  - Linha reta entre pontos: curva suavizada desenha valores que não existem entre um mês e outro.
 *  - Mês, data ou número que não cabe no eixo some em vez de cobrir o vizinho. Nome de etapa ou de produto nunca some.
 *  - Legenda em uma linha só, com setas quando não cabe: quebrada em duas, no celular, cobria o eixo.
 */
type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRec) : isRec(v) ? [v] : [])
const PLOTTED = new Set(['bar', 'line', 'scatter'])
/** Largura fixa dos rótulos do eixo Y: é ela que mantém os dois quadros alinhados mês a mês. */
const AXIS_WIDTH = 84

const valueOf = (item: unknown): unknown => (isRec(item) ? item.value : item)
const hasValue = (item: unknown): boolean => {
  const v = valueOf(item)
  return Array.isArray(v) ? v.some((n) => n !== null && n !== undefined) : v !== null && v !== undefined && v !== '-'
}

/** Só verdadeiro quando há séries de barra, linha ou ponto e nenhuma tem valor. Zero é valor; ausente não é. */
export function isEmptyOption(option: unknown): boolean {
  if (!isRec(option)) return false
  const series = recs(option.series)
  return series.length > 0 && series.every((s) => PLOTTED.has(String(s.type)) && Array.isArray(s.data) && !s.data.some(hasValue))
}

/** Sequência (meses, datas, números) se lê com rótulos pulados; nomes não. */
const isSequence = (axis: Rec) => axis.type !== 'category' || (Array.isArray(axis.data) && axis.data.every((v) => /\d/.test(String(valueOf(v)))))

function fitLabels(axis: Rec): Rec {
  return isSequence(axis) ? { ...axis, axisLabel: { hideOverlap: true, ...(isRec(axis.axisLabel) ? axis.axisLabel : {}) } } : axis
}

function splitPanels(option: Rec, series: Rec[], xAxis: Rec, yAxes: Rec[]): Rec {
  const label = isRec(xAxis.axisLabel) ? xAxis.axisLabel : {}
  const text = isRec(label) ? { color: label.color, fontSize: 12, fontWeight: 600 } : {}
  const upper = series.filter((s) => s.yAxisIndex !== 1)
  const lower = series.filter((s) => s.yAxisIndex === 1)
  // Uma série só: o título já diz o que ela é. Duas ou mais: a legenda fica, sem as do quadro de baixo.
  const names = [...new Set(upper.map((s) => String(s.name ?? '')))]
  const single = names.length === 1
  const bottom = Number(label.rotate ?? 0) !== 0 ? 72 : 26
  const grid = { left: AXIS_WIDTH, right: 16, containLabel: false, outerBoundsMode: 'none' }
  const plainAxis = (axis: Rec, extra: Rec) => ({ ...axis, name: undefined, position: 'left', ...extra })
  return {
    ...option,
    title: [...(single ? [{ text: names[0], left: 0, top: 0, textStyle: text }] : []), { text: lower.map((s) => String(s.name ?? '')).join(' e '), left: 0, top: '58%', textStyle: text }],
    legend: single ? { show: false } : { ...(isRec(option.legend) ? option.legend : {}), top: 0, left: 0, bottom: undefined, data: names },
    grid: [{ ...grid, top: 34, height: '40%' }, { ...grid, top: '68%', bottom }],
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    xAxis: [{ ...xAxis, gridIndex: 0, axisLabel: { ...label, show: false }, axisTick: { show: false } }, { ...xAxis, gridIndex: 1 }],
    yAxis: [plainAxis(yAxes[0], { gridIndex: 0, splitNumber: 4 }), plainAxis(yAxes[1], { gridIndex: 1, splitNumber: 2, splitLine: yAxes[0].splitLine })],
    series: series.map((s) => (s.yAxisIndex === 1 ? { ...s, xAxisIndex: 1 } : { ...s, xAxisIndex: 0 })),
  }
}

export function tidyOption<T>(option: T): T {
  if (!isRec(option)) return option
  const series = recs(option.series).map((s) => (s.type === 'line' && s.smooth ? { ...s, smooth: false } : s))
  const xAxes = recs(option.xAxis).map(fitLabels)
  const yAxes = recs(option.yAxis).map(fitLabels)
  const out: Rec = {
    ...option,
    ...(Array.isArray(option.series) ? { series } : {}),
    ...(isRec(option.legend) ? { legend: { type: 'scroll', ...option.legend } } : {}),
    ...(option.xAxis ? { xAxis: Array.isArray(option.xAxis) ? xAxes : xAxes[0] } : {}),
    ...(option.yAxis ? { yAxis: Array.isArray(option.yAxis) ? yAxes : yAxes[0] } : {}),
  }
  const dual = xAxes.length === 1 && yAxes.length === 2 && series.some((s) => s.yAxisIndex === 1)
  return (dual ? splitPanels(out, series, xAxes[0], yAxes) : out) as T
}

/** Eixo de dinheiro curto ("R$ 350 mil"), que cabe na largura fixa. O valor completo fica na dica e na tabela. */
export function moneyAxis(value: number): string {
  return `R$ ${new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}`
}
