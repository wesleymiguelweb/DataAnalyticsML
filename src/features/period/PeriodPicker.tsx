import { useEffect, useMemo, useRef, useState } from 'react'
import { useEscapeKey } from '../../lib/useEscapeKey'
import { CalendarRange, Check } from 'lucide-react'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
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
  const rawSales = rangeQuery.data?.data_range?.vendas
  const rawAll = rangeQuery.data?.data_range?.all
  const sales = rawSales?.from && rawSales?.to ? rawSales : null
  const allRange = rawAll?.from && rawAll?.to ? rawAll : null
  const baseRange = sales ?? allRange
  const adsPeriods = useMemo(() => rangeQuery.data?.data_range?.ads ?? [], [rangeQuery.data])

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
    if (baseRange) items.push(...salesPresets(baseRange.to))
    for (const ads of adsPeriods) {
      items.push({ from: ads.from, to: ads.to, label: `Período dos Ads (${formatDate(ads.from)} a ${formatDate(ads.to)})` })
    }
    return items
  }, [baseRange, adsPeriods])

  const choose = (next: AnalysisPeriod) => {
    setPeriod(next)
    setCustom({ from: next.from ?? '', to: next.to ?? '' })
    setOpen(false)
  }
  const isActive = (item: AnalysisPeriod) => item.from === period.from && item.to === period.to
  const customValid = (custom.from || custom.to) && (!custom.from || !custom.to || custom.from <= custom.to)

  // `min-w-0`: o campo de data tem largura mínima própria e, sem isto, empurrava o botão Aplicar para fora do painel.
  const dateInput = 'h-8 w-full min-w-0 rounded-sm border border-line-strong bg-surface px-1.5 text-xs text-ink'

  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title="Período aplicado a todas as telas"
        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-3 text-xs whitespace-nowrap text-ink transition-colors hover:border-ink aria-expanded:border-ink"
      >
        <CalendarRange size={15} aria-hidden="true" className="shrink-0 text-muted" />
        <span className="shrink-0 font-semibold whitespace-nowrap">{period.label}</span>
        {periodText(period) !== period.label && <span className="shrink-0 whitespace-nowrap text-muted max-lg:hidden">{periodText(period)}</span>}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Escolher período"
          className="absolute top-11 right-0 z-40 w-[340px] rounded-lg border border-line bg-surface p-3 shadow-lg max-md:fixed max-md:inset-x-2 max-md:top-[70px] max-md:w-auto"
        >
          <p className="mb-2 text-xs text-muted">
            Vale para todas as telas.{' '}
            {sales
              ? <>Vendas publicadas: {formatDate(sales.from)} a {formatDate(sales.to)}.</>
              : allRange
                ? <>Base publicada: {formatDate(allRange.from)} a {formatDate(allRange.to)}.</>
                : 'Nenhuma base com datas publicada ainda.'}
          </p>
          <ul className="m-0 grid max-h-[300px] list-none gap-0.5 overflow-auto p-0">
            {presets.map((item) => (
              <li key={item.label}>
                <button
                  type="button"
                  onClick={() => choose(item)}
                  className={cx(
                    'grid w-full cursor-pointer grid-cols-[1fr_auto] items-center gap-x-2 rounded-sm px-2 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-subtle',
                    isActive(item) && 'bg-neutral-soft',
                  )}
                >
                  <span>{item.label}</span>
                  {periodText(item) !== item.label && <small className="col-start-1 text-xs text-muted">{periodText(item)}</small>}
                  {isActive(item) && <Check size={14} aria-hidden="true" className="col-start-2 row-span-2 row-start-1 text-info" />}
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 border-t border-line-subtle pt-2.5">
            <label className="grid min-w-0 gap-1 text-xs text-muted">
              De
              <input type="date" className={dateInput} value={custom.from} onChange={(event) => setCustom((c) => ({ ...c, from: event.target.value }))} />
            </label>
            <label className="grid min-w-0 gap-1 text-xs text-muted">
              Até
              <input type="date" className={dateInput} value={custom.to} onChange={(event) => setCustom((c) => ({ ...c, to: event.target.value }))} />
            </label>
            <Button
              variant="primary"
              size="sm"
              disabled={!customValid}
              onClick={() => choose({ from: custom.from || null, to: custom.to || null, label: 'Personalizado' })}
            >
              Aplicar
            </Button>
          </div>
          {!customValid && custom.from && custom.to && <p className="mt-1.5 text-xs text-negative-strong">A data inicial é posterior à final.</p>}
        </div>
      )}
    </div>
  )
}
