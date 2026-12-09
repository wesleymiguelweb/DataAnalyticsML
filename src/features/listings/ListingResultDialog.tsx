import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { formatDecimal, formatPercent } from '../../lib/format'
import { cascadeForListing, type Economics } from './cascade'
import { ResultCascade } from './ResultCascade'

/** Detalhe de um anúncio: a cascata completa do período, com os avisos do que ficou de fora. */
export function ListingResultDialog({ title, subtitle, economics, onClose }: {
  title: string
  subtitle: string
  economics: Economics
  onClose: () => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current()
      // O botão Fechar é o único elemento focável: Tab não deve levar o foco para a página atrás.
      if (event.key === 'Tab') { event.preventDefault(); closeRef.current?.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); opener?.focus?.() }
  }, [])

  const e = economics
  const units = formatDecimal(e.units, 0) ?? '—'
  // Portal: dentro da <td> o diálogo herdaria alinhamento, nowrap e empilhamento da célula (e ficaria sob a coluna fixa).
  return createPortal(
    <div className="lp-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="lp-dialog" role="dialog" aria-modal="true" aria-labelledby="lp-dialog-title">
        <header className="lp-dialog-head">
          <div>
            <h3 id="lp-dialog-title">{title}</h3>
            <p>{subtitle}</p>
          </div>
          <button ref={closeRef} type="button" className="lp-dialog-close" onClick={onClose} aria-label="Fechar"><X size={18} aria-hidden="true" /></button>
        </header>
        <ResultCascade rows={cascadeForListing(e)} caption={`Cascata de resultado de ${title}`} />
        <ul className="lp-dialog-notes">
          <li>
            {units} {units === '1' ? 'unidade vendida' : 'unidades vendidas'} em {e.lines} {e.lines === 1 ? 'linha' : 'linhas'} do relatório de Vendas.
            {e.allocated_lines > 0 && ` ${e.allocated_lines} ${e.allocated_lines === 1 ? 'veio' : 'vieram'} de pacote com vários produtos: o dinheiro foi repartido pelo preço, é estimativa.`}
          </li>
          {e.spend !== null && <li>Ads: ACOS {e.acos === null ? '—' : formatPercent(e.acos, { decimals: 1 })} (gasto ÷ receita atribuída) e TACOS {e.tacos === null ? '—' : formatPercent(e.tacos, { decimals: 1 })} (gasto ÷ vendas brutas do anúncio). A receita atribuída é do Mercado Ads, não é venda a mais.</li>}
          <li>Custo do produto é opcional: sem ele a cascata vai até “Sobra após Ads, antes do custo do produto”.</li>
        </ul>
      </div>
    </div>,
    document.body,
  )
}
