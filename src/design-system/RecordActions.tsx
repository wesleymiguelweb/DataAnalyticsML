import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Archive, Check, Pencil, X } from 'lucide-react'
import { api } from '../lib/api'

type Props = {
  /** Endereço do registro: PUT corrige o valor, DELETE arquiva. */
  path: string
  /** Campo corrigido no PUT; sem ele, a linha só pode ser removida. */
  field?: string
  value?: string
  /** O que é, para os rótulos: "meta de net_sales". */
  name: string
  removeLabel?: string
  onDone?: (message: string) => void
}

const ICON = 'icon-button size-7'

/** Corrigir o valor e arquivar um registro na própria linha. Arquivar confirma no mesmo lugar; nada sai do histórico. */
export function RecordActions({ path, field, value = '', name, removeLabel = 'Arquivar', onDone }: Props) {
  const [mode, setMode] = useState<'view' | 'edit' | 'confirm'>('view')
  const [draft, setDraft] = useState('')
  const run = useMutation({
    mutationFn: (next: string | null) => next === null
      ? api(path, { method: 'DELETE' })
      : api(path, { method: 'PUT', body: JSON.stringify({ [field!]: next.trim().replace(',', '.') }) }),
    onSuccess: (_result, next) => {
      setMode('view')
      onDone?.(next === null ? `Pronto: ${name} saiu da lista e continua no histórico.` : `Pronto: ${name} corrigida. O valor anterior fica no histórico.`)
    },
    onError: () => undefined,
  })
  const error = run.isError ? <small role="alert" className="block text-negative">{run.error instanceof Error ? run.error.message : 'Não foi salvo.'}</small> : null

  if (mode === 'edit') {
    return (
      <form className="flex flex-wrap items-center justify-end gap-1.5" onSubmit={(event) => { event.preventDefault(); run.mutate(draft) }}>
        <input autoFocus className="ab-input" inputMode="decimal" aria-label={`Novo valor da ${name}`} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button type="submit" className={ICON} aria-label={`Salvar ${name}`} disabled={run.isPending || !draft.trim()}><Check size={14} /></button>
        <button type="button" className={ICON} aria-label="Cancelar" onClick={() => { setMode('view'); run.reset() }}><X size={14} /></button>
        {error}
      </form>
    )
  }
  if (mode === 'confirm') {
    return (
      <span className="flex flex-wrap items-center justify-end gap-1.5">
        <button type="button" className="secondary-button" disabled={run.isPending} onClick={() => run.mutate(null)}>{removeLabel} {name}?</button>
        <button type="button" className={ICON} aria-label="Cancelar" onClick={() => { setMode('view'); run.reset() }}><X size={14} /></button>
        {error}
      </span>
    )
  }
  return (
    <span className="flex items-center justify-end gap-1.5">
      {field && <button type="button" className={ICON} aria-label={`Editar ${name}`} title="Editar" onClick={() => { setDraft(value.replace('.', ',')); setMode('edit') }}><Pencil size={14} /></button>}
      <button type="button" className={ICON} aria-label={`${removeLabel} ${name}`} title={removeLabel} onClick={() => setMode('confirm')}><Archive size={14} /></button>
    </span>
  )
}
