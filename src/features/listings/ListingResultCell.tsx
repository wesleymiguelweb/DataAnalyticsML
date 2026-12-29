import { useState } from 'react'
import { formatMoney } from '../../lib/format'
import { MASK, type Economics } from './cascade'
import { ListingResultDialog } from './ListingResultDialog'

const money = (value: string | null) => (value === MASK ? MASK : formatMoney(value))
const LABEL: Record<string, string> = { unit_cost: 'custo do produto', fee_rate: 'tarifa', fixed_fee: 'taxa fixa', tax: 'imposto sobre a venda', sales: 'vendas do mesmo período', variation: 'saber qual variação vendeu' }

/**
 * Resultado do anúncio na tabela: a sobra após Ads (antes do custo do produto) em destaque, a contribuição com custo só
 * quando o custo foi informado. Sem vendas no relatório de Vendas, mostra a estimativa pelo relatório de desempenho.
 */
export function ListingResultCell({ title, subtitle, economics, estimate, missing, fromSales = false }: {
  fromSales?: boolean
  title: string
  subtitle: string
  economics: Economics | null
  /** Com fromSales: lucro antes dos Ads pelas vendas. Sem: relatório de desempenho + custo, tarifa e taxa digitados. */
  estimate: string | null
  missing: string[]
}) {
  const [open, setOpen] = useState(false)
  if (economics === null || economics === undefined) {
    if (estimate === null || estimate === undefined) {
      const what = missing.map((name) => LABEL[name] ?? name).join(', ')
      return <span className="lp-small-sample" title={what ? fromSales ? `Falta: ${what}.` : `Falta: ${what}. Ou importe o relatório de Vendas para ver a cascata completa.` : 'Sem vendas no período: nada a estimar.'}>—</span>
    }
    return (
      <span className="lp-result" title={fromSales ? 'Vendas do período menos tarifa, frete, imposto e custo do produto. Não desconta Ads.' : 'Estimativa: vendas brutas (arredondadas pelo ML) − custo × unidades − tarifa − taxa. Sem o relatório de Vendas não há frete, imposto nem Ads.'}>
        <strong className={estimate.startsWith('-') ? 'lp-negative' : undefined}>{money(estimate)}</strong>
        {!fromSales && <small>estimativa</small>}
      </span>
    )
  }
  const e = economics
  const headline = e.ads_known ? e.after_ads_before_cost : e.before_cost_before_ads
  const headlineLabel = e.ads_known ? 'após Ads, antes do custo' : 'antes do Ads e do custo'
  return (
    <>
      <button type="button" className="lp-result" aria-haspopup="dialog" onClick={() => setOpen(true)} aria-label={`Ver a cascata de resultado de ${title}`}>
        <strong className={headline?.startsWith('-') ? 'lp-negative' : undefined}>{money(headline)}</strong>
        <small>{headlineLabel}</small>
        {e.contribution_after_ads !== null && e.ads_known && <small className="lp-result-cost">com custo: {money(e.contribution_after_ads)}</small>}
        {e.contribution_before_ads !== null && !e.ads_known && <small className="lp-result-cost">com custo: {money(e.contribution_before_ads)}</small>}
      </button>
      {open && <ListingResultDialog title={title} subtitle={subtitle} economics={e} onClose={() => setOpen(false)} />}
    </>
  )
}
