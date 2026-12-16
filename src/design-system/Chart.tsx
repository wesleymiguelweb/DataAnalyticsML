import { useEffect, useRef, type ComponentProps } from 'react'
import ReactECharts from 'echarts-for-react'
import { dashTheme } from '../lib/chartTheme'
import { useThemeMode } from '../lib/theme'
import { ChartDataView, type ChartTableData } from './ChartDataView'

type ChartProps = Omit<ComponentProps<typeof ReactECharts>, 'aria-label'> & {
  /** O que o gráfico mostra, em uma frase (métrica, unidade e recorte). Obrigatório: o canvas não é lido por leitor de tela. */
  label: string
  /** Alternativa com valores textuais da mesma fonte, sem inferir semântica/precisão de `option`. */
  dataTable?: ChartTableData
}

/**
 * Gráfico ECharts com descrição acessível obrigatória e tema da interface aplicado.
 *
 * O ECharts desenha em `<canvas>`, que tecnologia assistiva não lê. Este componente envolve o gráfico em
 * `role="img"` com `aria-label`, e o TypeScript recusa um gráfico sem `label`: nenhuma tela nova nasce com
 * gráfico mudo. A descrição não substitui a tabela ao lado nem o título visível do cartão — complementa.
 *
 * O tema (claro/escuro) vem de `lib/theme`. O ECharts fixa o tema na criação da instância, então a troca de tema
 * remonta o gráfico pelo `key`; a opção da tela continua vencendo o tema, como antes.
 */
export function Chart({ label, theme, dataTable, ...rest }: ChartProps) {
  const mode = useThemeMode()
  const container = useRef<HTMLDivElement>(null)
  const instance = useRef<ReactECharts>(null)
  const hasTable = Boolean(dataTable)
  const autoResize = rest.autoResize

  useEffect(() => {
    const element = container.current
    if (!element || !hasTable || autoResize === false || typeof ResizeObserver === 'undefined') return
    // Uma troca de tema pode remontar o canvas enquanto a aba está oculta (largura zero).
    // Redimensiona ao reaparecer, sem recriar a instância nem perder seleção/zoom.
    const observer = new ResizeObserver((entries) => {
      if (entries.some(({ contentRect }) => contentRect.width > 0 && contentRect.height > 0)) {
        instance.current?.getEchartsInstance()?.resize({ width: 'auto', height: 'auto' })
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [mode, hasTable, autoResize])

  const chart = (
    <div ref={container} role="img" aria-label={label}>
      <ReactECharts ref={instance} key={mode} theme={theme ?? dashTheme(mode)} {...rest} />
    </div>
  )
  return dataTable ? <ChartDataView label={label} data={dataTable}>{chart}</ChartDataView> : chart
}
