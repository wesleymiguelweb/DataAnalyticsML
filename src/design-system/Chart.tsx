import type { ComponentProps } from 'react'
import ReactECharts from 'echarts-for-react'

type ChartProps = Omit<ComponentProps<typeof ReactECharts>, 'aria-label'> & {
  /** O que o gráfico mostra, em uma frase (métrica, unidade e recorte). Obrigatório: o canvas não é lido por leitor de tela. */
  label: string
}

/**
 * Gráfico ECharts com descrição acessível obrigatória.
 *
 * O ECharts desenha em `<canvas>`, que tecnologia assistiva não lê. Este componente envolve o gráfico em
 * `role="img"` com `aria-label`, e o TypeScript recusa um gráfico sem `label`: nenhuma tela nova nasce com
 * gráfico mudo. A descrição não substitui a tabela ao lado nem o título visível do cartão — complementa.
 */
export function Chart({ label, ...rest }: ChartProps) {
  return (
    <div role="img" aria-label={label}>
      <ReactECharts {...rest} />
    </div>
  )
}
