import { useEffect, useMemo, useState, type ComponentProps } from 'react'
import { isEmptyOption, tidyOption } from './chartLayout'
import ReactECharts from 'echarts-for-react'
import { dashTheme } from '../lib/chartTheme'
import { useThemeMode } from '../lib/theme'

export type ChartClickPayload = {
  name?: string
  seriesName?: string
  dataIndex?: number
  value?: unknown
  data?: Record<string, unknown>
  raw?: Record<string, unknown>
  sku?: string
}

type ChartProps = Omit<ComponentProps<typeof ReactECharts>, 'aria-label'> & {
  /** O que o gráfico mostra, em uma frase (métrica, unidade e recorte). Obrigatório: o canvas não é lido por leitor de tela. */
  label: string
  /** Manipulador tipado de clique em ponto, barra, bolha ou bloco do gráfico. */
  onPointClick?: (payload: ChartClickPayload) => void
  /** Desativa a transição animada apenas quando explícito (ex.: minisparklines de 34px). */
  disableAnimation?: boolean
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(mq.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  return reduced
}

function extractClickPayload(params: unknown): ChartClickPayload {
  const p = (params ?? {}) as Record<string, unknown>
  const data = p.data && typeof p.data === 'object' ? (p.data as Record<string, unknown>) : undefined
  const raw =
    data?.raw && typeof data.raw === 'object'
      ? (data.raw as Record<string, unknown>)
      : data?.point && typeof data.point === 'object'
        ? (data.point as Record<string, unknown>)
        : undefined
  const skuCandidate =
    (typeof data?.sku === 'string' && data.sku) ||
    (typeof raw?.sku === 'string' && raw.sku) ||
    undefined

  return {
    name: typeof p.name === 'string' ? p.name : undefined,
    seriesName: typeof p.seriesName === 'string' ? p.seriesName : undefined,
    dataIndex: typeof p.dataIndex === 'number' ? p.dataIndex : undefined,
    value: p.value,
    data,
    raw,
    sku: skuCandidate,
  }
}

/**
 * Gráfico ECharts com descrição acessível obrigatória, tema claro/escuro sincronizado,
 * animações suaves (respeitando prefers-reduced-motion) e suporte a clique em pontos/SKUs.
 */
export function Chart({
  label,
  theme,
  option,
  onPointClick,
  onEvents,
  disableAnimation = false,
  notMerge = true,
  className,
  ...rest
}: ChartProps) {
  const mode = useThemeMode()
  const reducedMotion = usePrefersReducedMotion()

  const resolvedOption = useMemo(() => {
    if (!option || typeof option !== 'object') return option
    const opt = tidyOption(option as Record<string, unknown>)
    const shouldAnimate = !disableAnimation && !reducedMotion
    return {
      ...opt,
      animation: shouldAnimate,
      animationDuration: shouldAnimate ? (opt.animationDuration ?? 520) : 0,
      animationDurationUpdate: shouldAnimate ? (opt.animationDurationUpdate ?? 360) : 0,
      animationEasing: opt.animationEasing ?? 'cubicOut',
      animationEasingUpdate: opt.animationEasingUpdate ?? 'cubicInOut',
    }
  }, [option, disableAnimation, reducedMotion])

  const mergedEvents = useMemo(() => {
    if (!onPointClick && !onEvents) return undefined
    return {
      ...(onEvents ?? {}),
      ...(onPointClick
        ? {
            click: (params: unknown) => {
              onEvents?.click?.(params)
              onPointClick(extractClickPayload(params))
            },
          }
        : {}),
    }
  }, [onPointClick, onEvents])

  if (isEmptyOption(option)) return <p role="status" className="m-0 rounded-md border border-dashed border-line px-4 py-6 text-center text-sm text-muted">Sem dado no período para este gráfico.</p>

  return (
    <div
      role="img"
      aria-label={label}
      className={[onPointClick ? 'ds-chart--interactive' : '', className ?? ''].filter(Boolean).join(' ') || undefined}
    >
      <ReactECharts
        key={mode}
        theme={theme ?? dashTheme(mode)}
        option={resolvedOption}
        notMerge={notMerge}
        onEvents={mergedEvents}
        {...rest}
      />
    </div>
  )
}
