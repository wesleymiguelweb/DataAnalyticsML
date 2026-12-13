import { C, alpha } from '../lib/chartTheme'

/**
 * Minigráfico decorativo de um cartão (a linha das referências): área translúcida + linha fina.
 *
 * Só desenha — os números exibidos continuam sendo os textos formatados do cartão. Recebe números já
 * convertidos para desenho (como os gráficos ECharts já fazem); `null` quebra a linha em vez de virar zero.
 * Com menos de dois pontos válidos não renderiza nada: um traço inventado seria dado falso.
 * `aria-hidden`: a informação está no texto do cartão, não no desenho.
 */
export function Sparkline({
  points,
  color = C.blue,
  height = 30,
  animated = true,
}: {
  points: Array<number | null>
  color?: string
  height?: number
  /** Entrada desenhada (padrão Pulse): a linha se traça em ~900ms e a área entra logo depois. */
  animated?: boolean
}) {
  const valid = points.filter((p): p is number => p != null && Number.isFinite(p))
  if (valid.length < 2) return null

  const width = 120
  const min = Math.min(...valid)
  const max = Math.max(...valid)
  const span = max - min || 1
  const x = (i: number) => (i / (points.length - 1)) * width
  const y = (v: number) => 2 + (1 - (v - min) / span) * (height - 6)

  // Um subcaminho por trecho contínuo (sem null): a linha retoma depois da lacuna, não a atravessa.
  const segments: Array<Array<[number, number]>> = []
  let current: Array<[number, number]> = []
  points.forEach((p, i) => {
    if (p == null || !Number.isFinite(p)) {
      if (current.length > 1) segments.push(current)
      current = []
      return
    }
    current.push([x(i), y(p)])
  })
  if (current.length > 1) segments.push(current)
  if (!segments.length) return null

  const line = segments
    .map((seg) => seg.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`).join(' '))
    .join(' ')
  const area = segments
    .map((seg) => {
      const head = seg.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ')
      return `${head} L${seg[seg.length - 1][0].toFixed(1)},${height} L${seg[0][0].toFixed(1)},${height} Z`
    })
    .join(' ')

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="mt-1 h-[30px] w-full"
    >
      <path d={area} fill={alpha(color, 0.16)} stroke="none" className={animated ? 'spark-fade' : undefined} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        pathLength={animated ? 1 : undefined}
        className={animated ? 'spark-draw' : undefined}
      />
    </svg>
  )
}
