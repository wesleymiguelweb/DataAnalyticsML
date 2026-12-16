import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { CalendarRange, Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { cx } from '../../design-system/cx'
import { formatDate } from '../../lib/format'
import { useEscapeKey } from '../../lib/useEscapeKey'
import { ALL_HISTORY, setPeriod, type AnalysisPeriod } from '../../lib/period'
import { salesPresets } from '../period/presets'
import { periodText, useDataRange, usePeriod } from '../period/usePeriod'
import {
  WEEKDAY_LABELS, customRangeSchema, dayLabel, isIsoDay, isoDay, monthCells, monthTitle, shiftMonth,
  type CustomRange,
} from './dateRange'

function todayIso(): string {
  const now = new Date()
  return isoDay(now.getFullYear(), now.getMonth(), now.getDate())
}

/** Ano/mês visível a partir de um dia ISO (ou do mês corrente, se o recorte ainda não tem início). */
function visibleMonth(iso: string | null): { year: number; month: number } {
  const pivot = iso && isIsoDay(iso) ? iso : todayIso()
  return { year: Number(pivot.slice(0, 4)), month: Number(pivot.slice(5, 7)) - 1 }
}

/**
 * Seletor de período do painel premium: atalhos dos relatórios publicados, calendário para
 * montar o recorte dia a dia e os dois campos para digitar. Vale para todas as telas (é o
 * período global); personalizado inválido não aplica — o erro fica no campo, com o motivo.
 * A abertura, a troca de mês e a troca de data são animações físicas (spring), desligadas
 * quando o sistema pede menos movimento.
 */
export function DatePanel() {
  const period = usePeriod()
  const reduceMotion = useReducedMotion()
  const [open, setOpen] = useState(false)
  const [visible, setVisible] = useState(() => visibleMonth(period.from))
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const rangeQuery = useDataRange()
  const sales = rangeQuery.data?.data_range.vendas ?? null

  const form = useForm<CustomRange>({
    resolver: zodResolver(customRangeSchema),
    mode: 'onChange',
    defaultValues: { from: period.from ?? '', to: period.to ?? '' },
  })
  const { errors } = form.formState
  const from = form.watch('from')
  const to = form.watch('to')

  const close = () => {
    setOpen(false)
    triggerRef.current?.focus()
  }
  useEscapeKey(open, close)

  useEffect(() => {
    if (!open) return
    form.reset({ from: period.from ?? '', to: period.to ?? '' })
    setVisible(visibleMonth(period.from ?? sales?.to ?? null))
    // Diálogo centralizado (portal): a página atrás não rola e o foco entra no diálogo.
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialogRef.current?.focus()
    return () => {
      document.body.style.overflow = previousOverflow
    }
    // Ao abrir: o formulário e o calendário partem do recorte que está valendo.
  }, [open])

  const presets = useMemo(() => {
    const items: AnalysisPeriod[] = [ALL_HISTORY]
    if (sales) items.push(...salesPresets(sales.to))
    for (const ads of rangeQuery.data?.data_range.ads ?? []) {
      items.push({ from: ads.from, to: ads.to, label: `Período dos Ads (${formatDate(ads.from)} a ${formatDate(ads.to)})` })
    }
    return items
  }, [rangeQuery.data, sales])

  const choose = (next: AnalysisPeriod) => {
    setPeriod(next)
    close()
  }
  const isActive = (item: AnalysisPeriod) => item.from === period.from && item.to === period.to

  /** Clique no calendário: o primeiro dia abre o recorte, o segundo fecha — nos dois sentidos. */
  const pickDay = (iso: string) => {
    const currentFrom = form.getValues('from')
    const currentTo = form.getValues('to')
    const opts = { shouldValidate: true, shouldTouch: true } as const
    if (!currentFrom || (currentFrom && currentTo)) {
      form.setValue('from', iso, opts)
      form.setValue('to', '', opts)
    } else if (iso < currentFrom) {
      form.setValue('from', iso, opts)
      form.setValue('to', currentFrom, opts)
    } else {
      form.setValue('to', iso, opts)
    }
  }

  const cells = monthCells(visible.year, visible.month)
  const today = todayIso()
  const spring = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 300, damping: 30 }

  const dateInput = cx(
    'h-8 w-full min-w-0 rounded-md border bg-surface px-1.5 text-xs text-ink transition-colors',
    'border-panel-line-strong focus:border-panel-accent',
  )

  /**
   * Tab circula dentro do diálogo: com `aria-modal`, o foco não deve escapar para o fundo.
   */
  const keepFocusInside = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return
    const dialog = dialogRef.current
    if (!dialog) return
    const items = Array.from(
      dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href]'),
    )
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div className="relative">
      <motion.button
        ref={triggerRef}
        type="button"
        whileTap={reduceMotion ? undefined : { scale: 0.97 }}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Período: ${period.label}. Trocar período`}
        title="Período aplicado a todas as telas"
        className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-panel-line bg-panel-card px-3.5 text-xs text-ink shadow-sm backdrop-blur-md transition-colors hover:border-panel-line-strong"
      >
        <span className="panel-chip grid size-6 shrink-0 place-items-center rounded-md" aria-hidden="true">
          <CalendarRange size={14} />
        </span>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={`${period.from ?? '-'}..${period.to ?? '-'}..${period.label}`}
            initial={reduceMotion ? false : { y: 8, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { y: -8, opacity: 0 }}
            transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
            className="font-semibold whitespace-nowrap"
          >
            {period.label}
          </motion.span>
        </AnimatePresence>
        {periodText(period) !== period.label && (
          <span className="max-md:hidden text-muted">{periodText(period)}</span>
        )}
      </motion.button>

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              key="periodo-fundo"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.18 }}
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) close()
              }}
              className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-overlay p-3 backdrop-blur-sm sm:items-center sm:p-4"
            >
              <motion.div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label="Escolher período"
                tabIndex={-1}
                onKeyDown={keepFocusInside}
                initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={spring}
                className="relative my-auto w-full max-w-[420px] overflow-hidden rounded-xl border border-panel-line bg-surface shadow-lg outline-none"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 bg-linear-to-r from-panel-accent via-panel-accent-2 to-panel-accent"
                />
                <div className="max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-ink">Período de análise</p>
                      <p className="mt-0.5 text-xs text-muted">
                        Vale para todas as telas.{' '}
                        {sales
                          ? <>Vendas publicadas: {formatDate(sales.from)} a {formatDate(sales.to)}.</>
                          : 'Nenhuma venda publicada ainda.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={close}
                      aria-label="Fechar seletor de período"
                      className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-panel-accent-soft hover:text-panel-accent-text"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>

                  <ul className="mt-3 grid max-h-[168px] list-none gap-0.5 overflow-auto p-0" aria-label="Atalhos de período">
                    {presets.map((item) => (
                      <li key={item.label}>
                        <button
                          type="button"
                          onClick={() => choose(item)}
                          aria-current={isActive(item) ? 'true' : undefined}
                          className={cx(
                            'grid w-full cursor-pointer grid-cols-[1fr_auto] items-center gap-x-2 rounded-md px-2 py-1.5 text-left text-xs text-ink transition-colors hover:bg-panel-accent-soft',
                            isActive(item) && 'bg-panel-accent-soft text-panel-accent-text',
                          )}
                        >
                          <span>{item.label}</span>
                          {periodText(item) !== item.label && (
                            <small className="col-start-1 text-xs text-muted">{periodText(item)}</small>
                          )}
                          {isActive(item) && <Check size={14} aria-hidden="true" className="col-start-2 row-span-2 row-start-1 text-panel-accent-text" />}
                        </button>
                      </li>
                    ))}
                  </ul>

                  <form
                    className="mt-3 border-t border-panel-line pt-3"
                    noValidate
                    onSubmit={form.handleSubmit((values) => {
                      setPeriod({ from: values.from, to: values.to, label: 'Personalizado' })
                      close()
                    })}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-label="Mês anterior"
                        onClick={() => setVisible((v) => shiftMonth(v.year, v.month, -1))}
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink transition-colors hover:bg-panel-accent-soft hover:text-panel-accent-text"
                      >
                        <ChevronLeft size={15} aria-hidden="true" />
                      </button>
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.p
                          key={`${visible.year}-${visible.month}`}
                          initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                          transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 340, damping: 30 }}
                          className="text-sm font-semibold text-ink capitalize"
                          aria-live="polite"
                        >
                          {monthTitle(visible.year, visible.month)}
                        </motion.p>
                      </AnimatePresence>
                      <button
                        type="button"
                        aria-label="Próximo mês"
                        onClick={() => setVisible((v) => shiftMonth(v.year, v.month, 1))}
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink transition-colors hover:bg-panel-accent-soft hover:text-panel-accent-text"
                      >
                        <ChevronRight size={15} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="mt-1 grid grid-cols-7 gap-0.5" role="group" aria-label={`Calendário de ${monthTitle(visible.year, visible.month)}`}>
                      {WEEKDAY_LABELS.map((label) => (
                        <span key={label} aria-hidden="true" className="py-1 text-center text-xs font-semibold text-faint">
                          {label}
                        </span>
                      ))}
                      {cells.map((iso, index) => {
                        if (!iso) return <span key={`vazio-${index}`} aria-hidden="true" />
                        const endpoint = iso === from || iso === to
                        const inRange = Boolean(from && to && iso > from && iso < to)
                        return (
                          <motion.button
                            key={iso}
                            type="button"
                            whileTap={reduceMotion ? undefined : { scale: 0.9 }}
                            onClick={() => pickDay(iso)}
                            aria-pressed={endpoint}
                            aria-label={iso === today ? `${dayLabel(iso)} (hoje)` : dayLabel(iso)}
                            className={cx(
                              'h-9 w-full cursor-pointer rounded-md text-xs tabular transition-colors',
                              endpoint
                                ? 'bg-panel-accent font-bold text-panel-accent-ink shadow-sm'
                                : inRange
                                  ? 'bg-panel-accent-soft text-panel-accent-text'
                                  : 'text-ink hover:bg-panel-accent-soft',
                              iso === today && !endpoint && 'ring-1 ring-panel-accent/40',
                            )}
                          >
                            {Number(iso.slice(8, 10))}
                          </motion.button>
                        )
                      })}
                    </div>

                    <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                      <label className="grid min-w-0 gap-1 text-xs text-muted">
                        De
                        <input
                          type="date"
                          className={dateInput}
                          aria-label="Data inicial"
                          aria-invalid={Boolean(errors.from)}
                          aria-describedby={errors.from ? 'painel-periodo-erro-inicio' : undefined}
                          {...form.register('from')}
                        />
                      </label>
                      <label className="grid min-w-0 gap-1 text-xs text-muted">
                        Até
                        <input
                          type="date"
                          className={dateInput}
                          aria-label="Data final"
                          aria-invalid={Boolean(errors.to)}
                          aria-describedby={errors.to ? 'painel-periodo-erro-fim' : undefined}
                          {...form.register('to')}
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={!form.formState.isValid}
                        className="panel-primary inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md px-3 text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Aplicar
                      </button>
                    </div>
                    {errors.from && (
                      <p id="painel-periodo-erro-inicio" role="alert" className="mt-1.5 text-xs text-negative-strong">
                        {errors.from.message}
                      </p>
                    )}
                    {errors.to && (
                      <p id="painel-periodo-erro-fim" role="alert" className="mt-1.5 text-xs text-negative-strong">
                        {errors.to.message}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-muted">
                      No calendário: toque no primeiro dia e depois no último; o intervalo entre eles entra no recorte.
                    </p>
                  </form>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  )
}
