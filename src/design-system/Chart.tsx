import type { ComponentProps } from 'react'
import ReactECharts from 'echarts-for-react'
import { dashTheme } from '../lib/chartTheme'
import { useThemeMode } from '../lib/theme'

type ChartProps = Omit<ComponentProps<typeof ReactECharts>, 'aria-label'> & {
  /** O que o gráfico mostra, em uma frase (métrica, unidade e recorte). Obrigatório: o canvas não é lido por leitor de tela. */
  label: string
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
export function Chart({ label, theme, ...rest }: ChartProps) {
  const mode = useThemeMode()
  return (
    <div role="img" aria-label={label}>
      <ReactECharts key={mode} theme={theme ?? dashTheme(mode)} {...rest} />
    </div>
  )
}
