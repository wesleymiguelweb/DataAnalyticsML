import { useEffect, useMemo, useRef, useState } from 'react'
import { useEscapeKey } from '../../lib/useEscapeKey'
import { CalendarRange, Check } from 'lucide-react'
import { formatDate } from '../../lib/format'
import { ALL_HISTORY, setPeriod, type AnalysisPeriod } from '../../lib/period'
import { periodText, useDataRange, usePeriod } from './usePeriod'

function shift(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`
}

function previousMonth(iso: string): { from: string; to: string } {
  const end = shift(monthStart(iso), -1)
  return { from: monthStart(end), to: end }
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

function monthLabel(iso: string): string {
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]}/${iso.slice(0, 4)}`
}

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
    if (sales) {
      const last = sales.to
      items.push({ from: shift(last, -6), to: last, label: 'Últimos 7 dias' })
      items.push({ from: shift(last, -29), to: last, label: 'Últimos 30 dias' })
      items.push({ from: shift(last, -89), to: last, label: 'Últimos 90 dias' })
      items.push({ from: monthStart(last), to: last, label: `Mês da última venda (${monthLabel(last)})` })
      const prev = previousMonth(last)
      items.push({ ...prev, label: `Mês anterior (${monthLabel(prev.from)})` })
    }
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
