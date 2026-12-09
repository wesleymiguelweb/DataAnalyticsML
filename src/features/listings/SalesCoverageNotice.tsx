import { Callout } from '../../design-system/primitives'
import { formatDate, formatMoney, formatPercent } from '../../lib/format'
import type { SalesVsReport } from './cascade'

/**
 * Aviso quando o bruto do relatório de Vendas não bate com o do relatório de desempenho. Os dois lados dizem coisas
 * diferentes: Vendas menor = período parcial; Vendas maior = períodos ou contas diferentes. Nos dois a cascata não é confiável.
 */
export function SalesCoverageNotice({ check, period }: { check: SalesVsReport; period?: { from: string; to: string } }) {
  if (check.direction !== 'below' && check.direction !== 'above') return null
  const sums = `${formatMoney(check.sales_gross)} em vendas brutas, ${formatPercent(check.ratio_pct, { decimals: 1 })} dos ${formatMoney(check.report_gross)} do relatório de desempenho`
  if (check.direction === 'below') {
    const range = period ? `${formatDate(period.from)} a ${formatDate(period.to)}` : 'o período'
    return (
      <Callout tone="warning" title="O relatório de Vendas não cobre o período inteiro">
        Ele soma {sums}. Exporte Vendas cobrindo {range} e importe de novo: enquanto isso a cascata está incompleta.
      </Callout>
    )
  }
  return (
    <Callout tone="warning" title="O relatório de Vendas soma mais que o de desempenho">
      Ele soma {sums}. Confira se os dois relatórios são da mesma conta e do mesmo período: enquanto isso, não use esta cascata para decidir.
    </Callout>
  )
}
