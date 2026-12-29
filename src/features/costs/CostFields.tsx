import { useState, type FormEvent } from 'react'
import { Pencil, Plus, Save, Trash2 } from 'lucide-react'
import { Callout, SegmentedControl } from '../../design-system/primitives'
import { formatMoney, formatPercent } from '../../lib/format'
import { parseCostInput } from '../listings/costInput'
import { HEADLINE, HISTORY_START, INPUT, RATE_HELP, show, since, toInput, useSaveCost, type CostFieldsData, type ExtraCost, type Rate, type Saved } from './costModel'

export function Effect({ label, saved }: { label: string; saved: Saved }) {
  const changed = HEADLINE.filter((h) => saved.before[h.id] !== saved.after[h.id])
  return (
    <Callout tone="positive" title={`${label}: salvo`}>
      {changed.length === 0 ? 'Os indicadores deste período não mudaram.' : (
        <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1 p-0">
          {changed.map((h) => <li key={h.id}>{h.label}: {show(saved.before[h.id], h.unit)} → <strong>{show(saved.after[h.id], h.unit)}</strong></li>)}
        </ul>
      )}
    </Callout>
  )
}

function RateField({ rate, validFrom, onSaved }: { rate: Rate; validFrom: string; onSaved: (label: string, saved: Saved) => void }) {
  const [text, setText] = useState(toInput(rate.value))
  const [error, setError] = useState('')
  const save = useSaveCost(onSaved)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const value = parseCostInput(text, rate.unit === 'percent' ? 'fee_rate' : 'unit_cost')
    if (value === 'invalid') { setError('Use um número, por exemplo 6,5.'); return }
    setError('')
    save.mutate({ path: `/api/v1/costs/rates/${rate.field}`, body: { value, valid_from: validFrom }, label: rate.label })
  }
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`rate-${rate.field}`} className="text-sm font-semibold text-ink">{rate.label} ({rate.unit === 'percent' ? '%' : 'R$'})</label>
      <span className="flex gap-2">
        <input id={`rate-${rate.field}`} inputMode="decimal" value={text} placeholder="não informado" onChange={(e) => setText(e.target.value)} className={`${INPUT} w-32`} />
        <button type="submit" className="secondary-button" disabled={save.isPending || text === toInput(rate.value)}><Save size={14} aria-hidden /> Salvar</button>
      </span>
      <small className="text-xs leading-normal text-muted">{rate.value !== null && rate.valid_from && <>Vale {since(rate.valid_from)}. </>}{RATE_HELP[rate.field]}</small>
      {(error || save.error) && <small role="alert" className="text-xs text-negative">{error || save.error?.message}</small>}
    </form>
  )
}


type Draft = { id: string | null; name: string; value: string; basis: string; origin: string; delivery: string }
const EMPTY: Draft = { id: null, name: '', value: '', basis: 'percent', origin: '', delivery: '' }
const PRESETS: Array<{ label: string; draft: Partial<Draft> }> = [
  { label: 'Entregador do Flex', draft: { name: 'Entregador do Flex', basis: 'shipment', delivery: 'flex' } },
  { label: 'DIFAL', draft: { name: 'DIFAL', basis: 'percent' } },
  { label: 'Antecipação de recebimento', draft: { name: 'Antecipação de recebimento', basis: 'percent' } },
  { label: 'Comissão de vendas', draft: { name: 'Comissão de vendas', basis: 'percent' } },
]

/** Taxas e custos que a pessoa cria: valor, forma de cobrança e a quais vendas se aplicam. */
function ExtraCosts({ data, validFrom, onSaved }: { data: CostFieldsData; validFrom: string; onSaved: (label: string, saved: Saved) => void }) {
  const { extras, options } = data
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const save = useSaveCost((label, saved) => { setDraft(null); onSaved(label, saved) })
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...(d ?? EMPTY), ...patch }))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!draft) return
    const value = parseCostInput(draft.value, draft.basis === 'percent' ? 'fee_rate' : 'unit_cost')
    if (value === 'invalid' || value === null) { setError('Use um número, por exemplo 12,50.'); return }
    setError('')
    save.mutate({
      path: `/api/v1/costs/extras${draft.id ? `/${draft.id}` : ''}`, method: draft.id ? 'PUT' : 'POST', label: draft.name,
      body: { name: draft.name, value, basis: draft.basis, origin: draft.origin || null, delivery: draft.delivery || null, valid_from: validFrom },
    })
  }
  const reach = (x: ExtraCost) => [x.delivery && options.delivery[x.delivery], x.origin && options.origin[x.origin]].filter(Boolean).join(', ') || 'todas as vendas'
  const select = (id: keyof Draft, label: string, choices: Record<string, string>, any?: string) => (
    <label className="flex flex-col gap-1 text-xs text-muted">{label}
      <select value={draft?.[id] ?? ''} onChange={(e) => set({ [id]: e.target.value })} className={INPUT}>
        {any && <option value="">{any}</option>}
        {Object.entries(choices).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  )
  return (
    <section aria-label="Outras taxas e custos" className="flex flex-col gap-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="m-0 text-sm font-semibold text-ink">Outras taxas e custos por venda</h4>
        {!draft && <button type="button" className="secondary-button" onClick={() => setDraft(EMPTY)}><Plus size={14} aria-hidden /> Adicionar</button>}
      </div>
      {extras.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {extras.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle py-1">
              <span className="min-w-0 text-ink">{x.name}: <strong className="tabular-nums">{x.basis === 'percent' ? `${formatPercent(x.value, { decimals: 2 })} da venda` : `${formatMoney(x.value)} ${options.basis[x.basis]?.replace('R$ ', '')}`}</strong> <small className="text-muted">em {reach(x)}, {since(x.valid_from)}</small></span>
              <span className="flex gap-1">
                <button type="button" className="secondary-button" aria-label={`Editar ${x.name}`} onClick={() => setDraft({ id: x.id, name: x.name, value: toInput(x.value), basis: x.basis, origin: x.origin ?? '', delivery: x.delivery ?? '' })}><Pencil size={14} aria-hidden /></button>
                <button type="button" className="secondary-button" aria-label={`Apagar ${x.name}`} disabled={save.isPending} onClick={() => save.mutate({ path: `/api/v1/costs/extras/${x.id}`, method: 'DELETE', body: {}, label: `${x.name} apagado` })}><Trash2 size={14} aria-hidden /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {!draft ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">Mais comuns:
          {PRESETS.filter((p) => !extras.some((x) => x.name === p.draft.name)).map((p) => <button key={p.label} type="button" className="link-button text-xs" onClick={() => setDraft({ ...EMPTY, ...p.draft })}>{p.label}</button>)}
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted">Nome<input required maxLength={60} value={draft.name} onChange={(e) => set({ name: e.target.value })} className={`${INPUT} w-52`} /></label>
          {select('basis', 'Cobrança', options.basis)}
          <label className="flex flex-col gap-1 text-xs text-muted">Valor ({draft.basis === 'percent' ? '%' : 'R$'})<input required inputMode="decimal" value={draft.value} onChange={(e) => set({ value: e.target.value })} className={`${INPUT} w-24`} /></label>
          {select('delivery', 'Só nas entregas', options.delivery, 'Todas')}
          {select('origin', 'Só nas vendas', options.origin, 'Todas')}
          <button type="submit" className="primary-button" disabled={save.isPending}><Save size={14} aria-hidden /> Salvar</button>
          <button type="button" className="secondary-button" onClick={() => { setDraft(null); setError('') }}>Cancelar</button>
        </form>
      )}
      {(error || save.error) && <small role="alert" className="text-xs text-negative">{error || save.error?.message}</small>}
    </section>
  )
}

/** Tudo o que nenhuma planilha traz, em um lugar só. Usado em Custos e impacto e em Resultado líquido. */
export function CostFields({ data, validFrom, onScope, onSaved }: { data: CostFieldsData; validFrom: string; onScope: (validFrom: string) => void; onSaved: (label: string, saved: Saved) => void }) {
  const [scope, setScope] = useState<'tudo' | 'data'>(validFrom === HISTORY_START ? 'tudo' : 'data')
  const date = validFrom === HISTORY_START ? '' : validFrom
  return (
    <section className="surface-card flex flex-col gap-4 p-4" aria-labelledby="costs-inform">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h3 id="costs-inform" className="m-0 text-base font-bold text-ink">Informe o que a planilha do Mercado Livre não traz</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          O que eu salvar vale para
          <SegmentedControl ariaLabel="Vigência do custo" value={scope} onChange={(next) => { setScope(next); if (next === 'tudo') onScope(HISTORY_START) }} options={[{ value: 'tudo', label: 'Todo o histórico' }, { value: 'data', label: 'A partir de uma data' }]} />
          {scope === 'data' && <input type="date" aria-label="Vale a partir de" value={date} onChange={(e) => onScope(e.target.value || HISTORY_START)} className={INPUT} />}
        </div>
      </div>
      {scope === 'data' && !date && <p role="alert" className="m-0 text-xs text-negative">Escolha a data. Sem ela, o valor vale para todo o histórico.</p>}
      <div className="grid gap-4 md:grid-cols-3">
        {data.rates.map((rate) => <RateField key={`${rate.field}:${rate.value}:${rate.valid_from}`} rate={rate} validFrom={validFrom} onSaved={onSaved} />)}
      </div>
      <ExtraCosts data={data} validFrom={validFrom} onSaved={onSaved} />
    </section>
  )
}
