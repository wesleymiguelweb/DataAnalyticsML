import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Plus, ShieldCheck } from 'lucide-react'
import { api } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { Callout, SectionHeading, Skeleton } from '../../design-system/primitives'
import './PlanningView.css'

type RecordRow = Record<string, unknown> & { created_at: string; status?: string }
type Catalogs = {
  metric_ids: string[]
  manual_fields: Array<{ field_code: string; label_pt: string; unit: string | null; entity_types: string[]; required: string[] }>
}

const GRAINS = ['account', 'category', 'campaign', 'ad', 'sku']

export function PlanningView() {
  const queryClient = useQueryClient()
  const [message, setMessage] = useState('')
  const [target, setTarget] = useState({ metric_id: 'net_sales', grain: 'account', period_start: '', period_end: '', target_value: '' })
  const [guardrail, setGuardrail] = useState({ metric_id: 'contribution_margin_after_ads', grain: 'account', min_value: '', effective_from: '' })
  const [manual, setManual] = useState({ entity_type: 'sku', entity_id: '', field_code: 'sku_unit_cost', value: '', currency_code: 'BRL', valid_from: '', justification: '', entry_kind: 'supplement', supersedes: '' })
  const [quarantine, setQuarantine] = useState({ batch_id: '', source_row: 1, reason_code: 'missing_cmv', payload: '{}' })

  const catalogs = useQuery({ queryKey: ['planning-catalogs'], queryFn: () => api<Catalogs>('/api/v1/planning/catalogs') })
  const targets = useQuery({ queryKey: ['planning-targets'], queryFn: async () => (await api<{ items: RecordRow[] }>('/api/v1/planning/targets')).items })
  const guardrails = useQuery({ queryKey: ['planning-guardrails'], queryFn: async () => (await api<{ items: RecordRow[] }>('/api/v1/planning/guardrails')).items })
  const entries = useQuery({ queryKey: ['planning-manual'], queryFn: async () => (await api<{ items: RecordRow[] }>('/api/v1/planning/manual-entries')).items })
  const quarantineRows = useQuery({ queryKey: ['planning-quarantine'], queryFn: async () => (await api<{ items: RecordRow[] }>('/api/v1/planning/quarantine')).items })

  const useSaveMutation = (path: string, reset: () => void) => useMutation({
    mutationFn: async (body: unknown) => api<unknown>(path, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { reset(); setMessage('Registro salvo.'); queryClient.invalidateQueries() },
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao salvar.'),
  })

  const targetMutation = useSaveMutation('/api/v1/planning/targets', () => setTarget({ metric_id: 'net_sales', grain: 'account', period_start: '', period_end: '', target_value: '' }))
  const guardrailMutation = useSaveMutation('/api/v1/planning/guardrails', () => setGuardrail({ metric_id: 'contribution_margin_after_ads', grain: 'account', min_value: '', effective_from: '' }))
  const manualMutation = useSaveMutation('/api/v1/planning/manual-entries', () => setManual({ entity_type: 'sku', entity_id: '', field_code: 'sku_unit_cost', value: '', currency_code: 'BRL', valid_from: '', justification: '', entry_kind: 'supplement', supersedes: '' }))
  const quarantineMutation = useSaveMutation('/api/v1/planning/quarantine', () => setQuarantine({ batch_id: '', source_row: 1, reason_code: 'missing_cmv', payload: '{}' }))

  const approve = useMutation({
    mutationFn: async (id: string) => api<unknown>(`/api/v1/planning/manual-entries/${id}/approve`, { method: 'POST' }),
    onSuccess: () => { setMessage('Entrada aprovada.'); queryClient.invalidateQueries() },
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao aprovar.'),
  })

  const resolve = useMutation({
    mutationFn: async ({ id, note }: { id: string; note: string }) => api<unknown>(`/api/v1/planning/quarantine/${id}/resolve`, { method: 'POST', body: JSON.stringify({ note }) }),
    onSuccess: () => { setMessage('Quarentena resolvida.'); queryClient.invalidateQueries() },
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao resolver.'),
  })

  const submit = (event: FormEvent, action: () => void) => { event.preventDefault(); action() }
  const metricOptions = catalogs.data?.metric_ids ?? []
  const fieldOptions = catalogs.data?.manual_fields ?? []
  const selectedField = fieldOptions.find((field) => field.field_code === manual.field_code)
  const entityOptions = selectedField?.entity_types?.length ? selectedField.entity_types : ['sku']

  return (
    <div className="content plan-view">
      <SectionHeading eyebrow="Governança" title="Planejamento e complementação manual" description="Metas, guardrails, entradas aprovadas e quarentena — todos validados pelos catálogos semânticos." />
      {message && <Callout tone="info" title="Resultado">{message}</Callout>}
      {catalogs.isLoading && <Skeleton lines={3} />}

      <div className="plan-grid">
        <section className="panel plan-card">
          <h2>Metas</h2>
          <form onSubmit={(event) => submit(event, () => targetMutation.mutate(target))}>
            <label><span>Métrica</span><select value={target.metric_id} onChange={(e) => setTarget({ ...target, metric_id: e.target.value })}>{metricOptions.map((id) => <option key={id} value={id}>{id}</option>)}</select></label>
            <label><span>Grão</span><select value={target.grain} onChange={(e) => setTarget({ ...target, grain: e.target.value })}>{GRAINS.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>
            <label><span>Início</span><input type="date" value={target.period_start} onChange={(e) => setTarget({ ...target, period_start: e.target.value })} required /></label>
            <label><span>Fim</span><input type="date" value={target.period_end} onChange={(e) => setTarget({ ...target, period_end: e.target.value })} required /></label>
            <label><span>Valor alvo</span><input inputMode="decimal" value={target.target_value} onChange={(e) => setTarget({ ...target, target_value: e.target.value })} placeholder="50000.00" required /></label>
            <button type="submit" className="secondary-button"><Plus size={14} /> Criar meta</button>
          </form>
          <div className="table-wrap"><table><thead><tr><th>Métrica</th><th>Grão</th><th>Período</th><th>Valor</th></tr></thead><tbody>
            {(targets.data ?? []).map((row) => <tr key={String(row.target_id)}><td>{String(row.metric_id)}</td><td>{String(row.grain)}</td><td>{String(row.period_start)} a {String(row.period_end)}</td><td>{String(row.target_value)}</td></tr>)}
          </tbody></table></div>
        </section>

        <section className="panel plan-card">
          <h2>Guardrails</h2>
          <form onSubmit={(event) => submit(event, () => guardrailMutation.mutate(guardrail))}>
            <label><span>Métrica</span><select value={guardrail.metric_id} onChange={(e) => setGuardrail({ ...guardrail, metric_id: e.target.value })}>{metricOptions.map((id) => <option key={id} value={id}>{id}</option>)}</select></label>
            <label><span>Mínimo</span><input inputMode="decimal" value={guardrail.min_value} onChange={(e) => setGuardrail({ ...guardrail, min_value: e.target.value })} placeholder="8.00" required /></label>
            <label><span>Vigente desde</span><input type="date" value={guardrail.effective_from} onChange={(e) => setGuardrail({ ...guardrail, effective_from: e.target.value })} required /></label>
            <button type="submit" className="secondary-button"><ShieldCheck size={14} /> Criar guardrail</button>
          </form>
          <div className="table-wrap"><table><thead><tr><th>Métrica</th><th>Grão</th><th>Mínimo</th><th>Vigência</th></tr></thead><tbody>
            {(guardrails.data ?? []).map((row) => <tr key={String(row.guardrail_id)}><td>{String(row.metric_id)}</td><td>{String(row.grain)}</td><td>{String(row.min_value)}</td><td>{String(row.effective_from)}</td></tr>)}
          </tbody></table></div>
        </section>
      </div>

      <section className="panel plan-card">
        <h2>Entradas manuais <span>status: pendente → aprovado por humano</span></h2>
        <form className="plan-form-row" onSubmit={(event) => submit(event, () => manualMutation.mutate(manual))}>
          <label><span>Entidade</span>
            <select value={manual.entity_type} onChange={(event) => setManual({ ...manual, entity_type: event.target.value })}>
              {entityOptions.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
          </label>
          <label><span>Campo</span><select
            value={manual.field_code}
            onChange={(event) => {
              const field = fieldOptions.find((item) => item.field_code === event.target.value)
              const nextType = field?.entity_types?.[0] ?? 'sku'
              setManual({ ...manual, field_code: event.target.value, entity_type: nextType, entity_id: nextType === 'profile' ? 'loja_oficial' : '' })
            }}
          >{fieldOptions.map((f) => <option key={f.field_code} value={f.field_code}>{f.label_pt}</option>)}</select></label>
          <label><span>{manual.entity_type === 'profile' ? 'Perfil' : 'ID da entidade'}</span><input value={manual.entity_id} onChange={(e) => setManual({ ...manual, entity_id: e.target.value })} required placeholder={manual.entity_type === 'profile' ? 'loja_oficial' : 'SKU ou anúncio'} /></label>
          <label><span>Valor {selectedField?.unit ? `(${selectedField.unit})` : ''}</span><input inputMode="decimal" value={manual.value} onChange={(e) => setManual({ ...manual, value: e.target.value })} required /></label>
          <label><span>{selectedField?.required?.includes('period') ? 'Início do período' : 'Vigência'}</span><input type="date" value={manual.valid_from} onChange={(e) => setManual({ ...manual, valid_from: e.target.value })} required /></label>
          <label><span>Tipo</span><select value={manual.entry_kind} onChange={(e) => setManual({ ...manual, entry_kind: e.target.value })}><option value="supplement">supplement</option><option value="correction">correction</option></select></label>
          <label><span>Justificativa</span><input value={manual.justification} onChange={(e) => setManual({ ...manual, justification: e.target.value })} required /></label>
          <button type="submit" className="secondary-button"><Plus size={14} /> Adicionar</button>
        </form>
        <div className="table-wrap"><table><thead><tr><th>Entidade</th><th>Campo</th><th>Valor</th><th>Tipo</th><th>Status</th><th></th></tr></thead><tbody>
          {(entries.data ?? []).map((row) => <tr key={String(row.entry_id)}>
            <td>{String(row.entity_id)}</td><td>{String(row.field_code)}</td><td>{String(row.value)}</td><td>{String(row.entry_kind)}</td><td>{String(row.status)}</td>
            <td>{row.status === 'pending_review' && <button type="button" onClick={() => approve.mutate(String(row.entry_id))}><Check size={12} /> Aprovar</button>}</td>
          </tr>)}
        </tbody></table></div>
      </section>

      <section className="panel plan-card">
        <h2>Quarentena</h2>
        <form className="plan-form-row" onSubmit={(event) => submit(event, () => quarantineMutation.mutate({ ...quarantine, payload: JSON.parse(quarantine.payload || '{}') }))}>
          <label><span>Lote</span><input value={quarantine.batch_id} onChange={(e) => setQuarantine({ ...quarantine, batch_id: e.target.value })} required /></label>
          <label><span>Linha</span><input type="number" value={quarantine.source_row} onChange={(e) => setQuarantine({ ...quarantine, source_row: Number(e.target.value) })} /></label>
          <label><span>Motivo</span><input value={quarantine.reason_code} onChange={(e) => setQuarantine({ ...quarantine, reason_code: e.target.value })} /></label>
          <label><span>Dados (JSON)</span><input value={quarantine.payload} onChange={(e) => setQuarantine({ ...quarantine, payload: e.target.value })} /></label>
          <button type="submit" className="secondary-button"><Plus size={14} /> Isolar linha</button>
        </form>
        <div className="table-wrap"><table><thead><tr><th>Lote</th><th>Linha</th><th>Motivo</th><th>Status</th><th>Criado</th><th></th></tr></thead><tbody>
          {(quarantineRows.data ?? []).map((row) => <tr key={String(row.quarantine_id)}>
            <td>{String(row.batch_id)}</td><td>{String(row.source_row)}</td><td>{String(row.reason_code)}</td><td>{String(row.status)}</td><td>{formatDateTime(String(row.created_at))}</td>
            <td>{row.status === 'pending' && <button type="button" onClick={() => resolve.mutate({ id: String(row.quarantine_id), note: 'Corrigido pelo operador' })}><Check size={12} /> Resolver</button>}</td>
          </tr>)}
        </tbody></table></div>
      </section>
    </div>
  )
}
