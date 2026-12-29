import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { api } from '../../lib/api'
import { parseCostInput } from '../listings/costInput'

const CATEGORIES = ['Assinaturas', 'Aluguel e Infraestrutura', 'Funcionários', 'Contador / Fiscal', 'Embalagens', 'Frete / Logística', 'Outros']
const KINDS = [
  { id: 'fixo', label: 'Fixo: todo mês' },
  { id: 'variavel', label: 'Variável: até eu informar outro valor' },
  { id: 'pontual', label: 'Pontual: só no mês de início' },
]
const FIELD = 'h-9 w-full rounded-sm border border-line-strong bg-surface px-2 text-sm text-ink'

/** Novo custo do mês (aluguel, equipe, contador): entra no DRE de cada mês da vigência. */
export function GeneralCostForm() {
  const client = useQueryClient()
  const empty = { name: '', kind: 'fixo', category: CATEGORIES[0], amount: '', valid_from: new Date().toISOString().slice(0, 7), valid_to: '' }
  const [form, setForm] = useState(empty)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const save = useMutation({
    mutationFn: (amount: string) => api('/api/v1/management/costs', { method: 'POST', body: JSON.stringify({ ...form, name: form.name.trim(), amount, valid_to: form.kind === 'pontual' ? null : form.valid_to || null }) }),
    onSuccess: () => { setMessage({ ok: true, text: `${form.name.trim()} salvo.` }); setForm({ ...empty, valid_from: form.valid_from }); void client.invalidateQueries(undefined, { cancelRefetch: false }) },
    onError: (err: Error) => setMessage({ ok: false, text: err.message }),
  })
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const amount = parseCostInput(form.amount, 'unit_cost')
    if (amount === null || amount === 'invalid') { setMessage({ ok: false, text: 'Valor inválido. Use, por exemplo, 3.300,00.' }); return }
    save.mutate(amount)
  }
  return (
    <section className="surface-card p-4" aria-labelledby="general-cost-new">
      <h3 id="general-cost-new" className="m-0 text-base font-bold text-ink">Novo custo do mês</h3>
      <form onSubmit={submit} className="mt-3 grid items-end gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr))]">
        <label className="grid gap-1 text-xs text-muted">Nome<input required value={form.name} onChange={set('name')} placeholder="Ex.: Aluguel" className={FIELD} /></label>
        <label className="grid gap-1 text-xs text-muted">Valor (R$)<input required inputMode="decimal" value={form.amount} onChange={set('amount')} placeholder="0,00" className={FIELD} /></label>
        <label className="grid gap-1 text-xs text-muted">Tipo<select value={form.kind} onChange={set('kind')} className={FIELD}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
        <label className="grid gap-1 text-xs text-muted">Categoria<select value={form.category} onChange={set('category')} className={FIELD}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="grid gap-1 text-xs text-muted">Começa em<input type="month" required value={form.valid_from} onChange={set('valid_from')} className={FIELD} /></label>
        {form.kind !== 'pontual' && <label className="grid gap-1 text-xs text-muted">Termina em (opcional)<input type="month" min={form.valid_from} value={form.valid_to} onChange={set('valid_to')} className={FIELD} /></label>}
        <button type="submit" className="primary-button" disabled={save.isPending}><Plus size={15} aria-hidden /> Adicionar</button>
      </form>
      {message && <p role="status" className={`m-0 mt-2 text-xs ${message.ok ? 'text-positive' : 'text-negative'}`}>{message.text}</p>}
    </section>
  )
}
