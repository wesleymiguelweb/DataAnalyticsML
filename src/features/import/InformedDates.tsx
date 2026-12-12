import { useId, useState, type ChangeEvent } from 'react'
import { Button } from '../../design-system/Button'
import { hintsProblem, localToday, type Hints, type Need } from './hints'

const FIELD = 'flex flex-col gap-1 text-xs font-semibold text-muted'
const INPUT = 'h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink'

/**
 * Pede as datas que o arquivo não traz (ou corrige as que vieram do nome do arquivo). Só manda de novo quando o
 * período está completo e na ordem certa; a nova prévia mostra o resultado antes de qualquer publicação.
 */
export function InformedDates({ needs, initial, busy, onApply, applyLabel = 'Ler de novo com essas datas' }: {
  needs: Need[]
  initial?: Hints
  busy: boolean
  onApply: (hints: Hints) => void
  applyLabel?: string
}) {
  const [hints, setHints] = useState<Hints>(initial ?? {})
  const problem = hintsProblem(needs, hints)
  const today = localToday()
  const id = useId()
  const set = (key: keyof Hints) => (event: ChangeEvent<HTMLInputElement>) =>
    setHints((current) => ({ ...current, [key]: event.target.value || undefined }))
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      aria-label="Datas informadas por você"
      onSubmit={(event) => {
        event.preventDefault()
        if (!problem) onApply(hints)
      }}
    >
      {needs.includes('period') && (
        <>
          <label className={FIELD} htmlFor={`${id}-start`}>
            Primeiro dia do período
            <input id={`${id}-start`} type="date" className={INPUT} max={today} value={hints.period_start ?? ''} onChange={set('period_start')} />
          </label>
          <label className={FIELD} htmlFor={`${id}-end`}>
            Último dia do período
            <input id={`${id}-end`} type="date" className={INPUT} max={today} value={hints.period_end ?? ''} onChange={set('period_end')} />
          </label>
        </>
      )}
      {needs.includes('captured_on') && (
        <label className={FIELD} htmlFor={`${id}-captured`}>
          Dia em que baixou a planilha
          <input id={`${id}-captured`} type="date" className={INPUT} max={today} value={hints.captured_on ?? ''} onChange={set('captured_on')} />
        </label>
      )}
      <Button type="submit" variant="primary" size="sm" disabled={busy || problem !== null}>{applyLabel}</Button>
      {problem && Object.values(hints).some(Boolean) && <p role="status" className="m-0 w-full text-xs text-muted">{problem}</p>}
    </form>
  )
}
