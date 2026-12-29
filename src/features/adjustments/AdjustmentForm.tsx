import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { KINDS, today, type Kind } from './adjustmentModel'

const INPUT = 'h-9 w-full rounded-sm border border-line-strong bg-surface px-2 text-sm text-ink'
const LABEL = 'flex min-w-36 flex-1 flex-col gap-1 text-xs font-semibold text-muted'
const toInput = (v: string | null) => (v === null ? '' : v.replace(/\.00$/, '').replace('.', ','))
const toDecimal = (v: string) => v.trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')

type Setting = { campaign: string; budget: string | null; target: string | null }
/** Registro do que a pessoa já mudou no Mercado Livre. Com `suggestion`, campanha e tipo vêm da recomendação. */
export function AdjustmentForm({ campaigns, suggestion, onDone }: {
  campaigns: Setting[]
  suggestion?: { campaign: string; kind: 'orcamento' | 'roas'; from: string; to: string; rule: string; grows: boolean }
  onDone: (campaign: string) => void
}) {
  const client = useQueryClient()
  const [campaign, setCampaign] = useState(suggestion?.campaign ?? '')
  const [kind, setKind] = useState<Kind>(suggestion?.kind ?? 'roas')
  const [from, setFrom] = useState(toInput(suggestion?.from ?? null))
  const [to, setTo] = useState(toInput(suggestion?.to ?? null))
  const [day, setDay] = useState(today())
  const [note, setNote] = useState('')
  const [checked, setChecked] = useState(false)
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api('/api/v1/management/ads-adjustments', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['ads-adjustments'] }, { cancelRefetch: false }); onDone(campaign) },
  })
  const valued = kind === 'orcamento' || kind === 'roas'
  const choose = (name: string, next: Kind) => {
    setCampaign(name)
    setKind(next)
    const own = campaigns.find((c) => c.campaign === name)
    setFrom(toInput((next === 'orcamento' ? own?.budget : next === 'roas' ? own?.target : null) ?? null))
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate({ campaign, kind, effective_date: day, note, rule: suggestion?.rule ?? 'manual', ...(valued && { from: toDecimal(from), to: toDecimal(to) }) })
  }
  const unit = kind === 'orcamento' ? 'R$ por dia' : 'ex.: 8,5'
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-md border border-line bg-surface-subtle p-4" aria-label={suggestion ? `Registrar ajuste de ${suggestion.campaign}` : 'Registrar ajuste'}>
      <div className="flex flex-wrap gap-3">
        {!suggestion && (
          <>
            <label className={LABEL}>Campanha
              <select required value={campaign} onChange={(e) => choose(e.target.value, kind)} className={INPUT}>
                <option value="">Escolha</option>
                {campaigns.map((c) => <option key={c.campaign}>{c.campaign}</option>)}
              </select>
            </label>
            <label className={LABEL}>O que mudou
              <select value={kind} onChange={(e) => choose(campaign, e.target.value as Kind)} className={INPUT}>
                {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
              </select>
            </label>
          </>
        )}
        {valued && (
          <>
            <label className={LABEL}>De<input inputMode="decimal" value={from} onChange={(e) => setFrom(e.target.value)} placeholder={unit} className={INPUT} /></label>
            <label className={LABEL}>Para<input required inputMode="decimal" value={to} onChange={(e) => setTo(e.target.value)} placeholder={unit} className={INPUT} /></label>
          </>
        )}
        <label className={LABEL}>Aplicado em<input required type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} className={INPUT} /></label>
        <label className={LABEL}>Anotação (opcional)<input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className={INPUT} /></label>
      </div>
      {suggestion?.grows && (
        <label className="flex items-start gap-2 text-sm text-ink">
          <input type="checkbox" required checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-1" />
          Conferi estoque, preço e prazo de entrega dos principais produtos da campanha.
        </label>
      )}
      {save.isError && <p role="alert" className="m-0 text-sm text-negative">{save.error.message}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="primary-button" disabled={save.isPending}>{save.isPending ? 'Salvando…' : 'Registrar ajuste'}</button>
        <small className="text-xs text-muted">Só anota o que você mudou no Mercado Livre. O app não altera campanhas.</small>
      </div>
    </form>
  )
}
