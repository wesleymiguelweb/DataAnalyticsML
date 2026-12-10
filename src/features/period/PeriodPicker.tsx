import { useEffect, useMemo, useRef, useState } from 'react'
import { useEscapeKey } from '../../lib/useEscapeKey'
import { CalendarRange, Check } from 'lucide-react'
import { formatDate } from '../../lib/format'
import { ALL_HISTORY, setPeriod, type AnalysisPeriod } from '../../lib/period'
import { salesPresets } from './presets'
import { periodText, useDataRange, usePeriod } from './usePeriod'

/**
 * Seletor de período do topo. Os atalhos contam a partir da última venda publicada (não de hoje),
 * para "últimos 30 dias" não cair num intervalo vazio quando o relatório é de dias atrás.
 * Os períodos dos relatórios de Ads aparecem como atalho: é o recorte em que vendas × Ads comparam.
 */
export function PeriodPicker() {
  const period = usePeriod()
  const [open, setOpen] = useState(false)
  useEscapeKey(open, () => setOpen(false))
  const [custom, setCustom] = useState({ from: period.from ?? '', to: period.to ?? '' })
  const ref = useRef<HTMLDivElement>(null)
  const rangeQuery = useDataRange()
  const sales = rangeQuery.data?.data_range.vendas ?? null
  const adsPeriods = useMemo(() => rangeQuery.data?.data_range.ads ?? [], [rangeQuery.data])

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const presets = useMemo(() => {
    const items: AnalysisPeriod[] = [ALL_HISTORY]
    if (sales) items.push(...salesPresets(sales.to))
    for (const ads of adsPeriods) {
      items.push({ from: ads.from, to: ads.to, label: `Período dos Ads (${formatDate(ads.from)} a ${formatDate(ads.to)})` })
    }
    return items
  }, [sales, adsPeriods])

  const choose = (next: AnalysisPeriod) => {
    setPeriod(next)
    setCustom({ from: next.from ?? '', to: next.to ?? '' })
    setOpen(false)
  }
  const isActive = (item: AnalysisPeriod) => item.from === period.from && item.to === period.to
  const customValid = (custom.from || custom.to) && (!custom.from || !custom.to || custom.from <= custom.to)

  return (
    <div className="period-picker" ref={ref}>
      <button
        type="button"
        className="period-picker__button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title="Período aplicado a todas as telas"
      >
        <CalendarRange size={15} aria-hidden="true" />
        <span className="period-picker__label">{period.label}</span>
        {periodText(period) !== period.label && <span className="period-picker__dates">{periodText(period)}</span>}
      </button>
      {open && (
        <div className="period-picker__panel" role="dialog" aria-label="Escolher período">
          <p className="period-picker__hint">
            Vale para todas as telas.{' '}
            {sales
              ? <>Vendas publicadas: {formatDate(sales.from)} a {formatDate(sales.to)}.</>
              : 'Nenhuma venda publicada ainda.'}
          </p>
          <ul>
            {presets.map((item) => (
              <li key={item.label}>
                <button type="button" onClick={() => choose(item)} className={isActive(item) ? 'is-active' : ''}>
                  <span>{item.label}</span>
                  {periodText(item) !== item.label && <small>{periodText(item)}</small>}
                  {isActive(item) && <Check size={14} aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
          <div className="period-picker__custom">
            <label>
              De
              <input type="date" value={custom.from} onChange={(event) => setCustom((c) => ({ ...c, from: event.target.value }))} />
            </label>
            <label>
              Até
              <input type="date" value={custom.to} onChange={(event) => setCustom((c) => ({ ...c, to: event.target.value }))} />
            </label>
            <button
              type="button"
              className="primary-button"
              disabled={!customValid}
              onClick={() => choose({ from: custom.from || null, to: custom.to || null, label: 'Personalizado' })}
            >
              Aplicar
            </button>
          </div>
          {!customValid && custom.from && custom.to && <p className="period-picker__error">A data inicial é posterior à final.</p>}
        </div>
      )}
    </div>
  )
}
