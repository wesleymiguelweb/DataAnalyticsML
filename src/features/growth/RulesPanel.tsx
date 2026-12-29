import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
import { StatusPill } from '../../design-system/primitives'
import { api } from '../../lib/api'
import type { QueueOk } from './queueModel'

const FIELD = 'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-info'

/** Limites escolhidos pela pessoa, conferidos a cada importação. A regra avisa; o que fazer continua vindo do Plano de ajustes. */
export function RulesPanel({ data, onNavigate }: { data: QueueOk; onNavigate: (view: string) => void }) {
  const client = useQueryClient()
  const [metric, setMetric] = useState(data.rule_metrics[0]?.id ?? '')
  const [limit, setLimit] = useState('')
  const [campaign, setCampaign] = useState('')
  const refresh = () => client.invalidateQueries({ queryKey: ['action-queue'] })
  const save = useMutation({ mutationFn: (body: Record<string, unknown>) => api('/api/v1/growth/rules', { method: 'POST', body: JSON.stringify(body) }), onSuccess: () => { setLimit(''); return refresh() } })
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/v1/growth/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }), onSuccess: refresh })
  const unit = data.rule_metrics.find((m) => m.id === metric)?.unit
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-5" aria-labelledby="rules-title">
      <div className="max-w-3xl"><h3 id="rules-title" className="m-0 text-base font-bold text-ink">Suas regras</h3><p className="m-0 text-sm text-muted">Você define o limite; o app confere cada campanha nos últimos 14 dias, a cada importação. A regra avisa, sem mudar nada no Mercado Livre.</p></div>
      {data.rules.length > 0 && (
        <ul className="m-0 list-none border-t border-line p-0">
          {data.rules.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 border-b border-line py-3 last:border-0">
              <span className="flex flex-wrap items-center gap-2 text-sm text-ink"><StatusPill tone={r.fired.length > 0 ? 'warning' : 'positive'}>{r.fired.length > 0 ? `Disparou em ${r.fired.length} de ${r.checked}` : r.checked > 0 ? 'Dentro do limite' : 'Sem gasto no ciclo'}</StatusPill><strong>{r.label}</strong><span className="text-muted">{r.campaign ?? 'todas as campanhas'}</span>
                <Button size="sm" variant="ghost" disabled={remove.isPending} aria-label={`Remover a regra ${r.label}`} onClick={() => remove.mutate(r.id)}>Remover</Button></span>
              {r.fired.length > 0 && <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm text-ink">{r.fired.map((f) => <li key={f.campaign}><strong>{f.campaign}</strong>: <span className="tabular-nums">{f.value}</span>{f.few_orders && ', com menos de 10 pedidos: pode ser acaso'}.{f.advice && <span className="text-muted"> Plano de ajustes: “{f.advice}”.</span>}</li>)}</ul>}
              {r.history.checks > 0 && <span className="text-xs text-muted">Nos {r.history.cycles} ciclos anteriores teria disparado {r.history.fired} de {r.history.checks} vezes.{r.history.fired / r.history.checks > 0.5 && ' Dispara demais para servir de alerta: reveja o limite.'}</span>}
            </li>
          ))}
        </ul>
      )}
      {data.rules.some((r) => r.fired.length > 0) && <div><Button size="sm" onClick={() => onNavigate('ads-diagnosis')}>Abrir Plano de ajustes</Button></div>}
      <form className="flex flex-wrap items-end gap-3" aria-label="Nova regra" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate({ metric, limit, campaign: campaign || null }) }}>
        <label className="flex flex-col gap-1 text-sm text-muted">Avisar quando<select className={FIELD} value={metric} onChange={(e) => setMetric(e.target.value)}>{data.rule_metrics.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
        <label className="flex flex-col gap-1 text-sm text-muted">Limite{unit && ` (${unit})`}<input className={cx(FIELD, 'w-28')} inputMode="decimal" required value={limit} aria-invalid={save.isError} onChange={(e) => setLimit(e.target.value)} /></label>
        <label className="flex flex-col gap-1 text-sm text-muted">Campanha<select className={FIELD} value={campaign} onChange={(e) => setCampaign(e.target.value)}><option value="">Todas</option>{data.campaigns.map((c) => <option key={c}>{c}</option>)}</select></label>
        <Button type="submit" disabled={save.isPending || !limit.trim()}>Criar regra</Button>
        {save.isError && <span role="alert" className="text-sm text-negative">{save.error.message}</span>}
      </form>
    </section>
  )
}
