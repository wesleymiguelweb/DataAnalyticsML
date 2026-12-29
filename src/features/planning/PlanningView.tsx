import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Check, Plus, ShieldCheck } from 'lucide-react'
import { api } from '../../lib/api'
import { formatDate, formatDateTime, formatDecimal, formatMoney } from '../../lib/format'
import { RecordActions } from '../../design-system/RecordActions'
import { Callout, Skeleton } from '../../design-system/primitives'
import './PlanningView.css'
import { ErrorState } from '../../design-system/QueryBoundary'

import { C } from '../../lib/chartTheme'
type RecordRow = Record<string, unknown> & { created_at: string; status?: string }
type Catalogs = {
  metric_ids: string[]
  manual_fields: Array<{
    field_code: string
    label_pt: string
    unit: string | null
    entity_types: string[]
    required: string[]
  }>
}

const GRAINS = [
  { id: 'account', label: 'Conta' },
  { id: 'category', label: 'Categoria' },
  { id: 'campaign', label: 'Campanha' },
  { id: 'ad', label: 'Anúncio' },
  { id: 'sku', label: 'SKU' },
]

/** Uma meta ou regra: as colunas de contexto, o valor e as ações de corrigir e arquivar. */
function PlanRow({ before, path, field, value, name, onDone }: { before: string[]; path: string; field: string; value: string; name: string; onDone: (message: string) => void }) {
  return (
    <tr>
      {before.map((text, index) => <td key={index}>{text}</td>)}
      <td>{formatDecimal(value, 2) ?? value}</td>
      <td><RecordActions path={path} field={field} value={value} name={name} onDone={onDone} /></td>
    </tr>
  )
}

export function PlanningView() {
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<'costs' | 'targets' | 'quarantine'>('costs')
  const [message, setMessage] = useState('')
  const [target, setTarget] = useState({
    metric_id: 'net_sales',
    grain: 'account',
    period_start: '',
    period_end: '',
    target_value: '',
  })
  const [guardrail, setGuardrail] = useState({
    metric_id: 'contribution_margin_after_ads',
    grain: 'account',
    min_value: '',
    effective_from: '',
  })
  const [quarantine, setQuarantine] = useState({
    batch_id: '',
    source_row: 1,
    reason_code: 'missing_cmv',
    payload: '{}',
  })

  const catalogs = useQuery({
    queryKey: ['planning-catalogs'],
    queryFn: () => api<Catalogs>('/api/v1/planning/catalogs'),
  })
  const targets = useQuery({
    queryKey: ['planning-targets'],
    queryFn: async () => (await api<{ items: RecordRow[] }>('/api/v1/planning/targets')).items,
  })
  const guardrails = useQuery({
    queryKey: ['planning-guardrails'],
    queryFn: async () => (await api<{ items: RecordRow[] }>('/api/v1/planning/guardrails')).items,
  })
  const entries = useQuery({
    queryKey: ['planning-manual'],
    queryFn: async () => (await api<{ items: RecordRow[] }>('/api/v1/planning/manual-entries')).items,
  })
  const quarantineRows = useQuery({
    queryKey: ['planning-quarantine'],
    queryFn: async () => (await api<{ items: RecordRow[] }>('/api/v1/planning/quarantine')).items,
  })

  const failedQuery = [catalogs, targets, guardrails, entries, quarantineRows].find((query) => query.isError && query.data === undefined)

  const useSaveMutation = (path: string, reset: () => void) =>
    useMutation({
      mutationFn: async (body: unknown) => api<unknown>(path, { method: 'POST', body: JSON.stringify(body) }),
      onSuccess: () => {
        reset()
        setMessage('Registro salvo com sucesso.')
        queryClient.invalidateQueries(undefined, { cancelRefetch: false })
      },
      onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao salvar.'),
    })

  const targetMutation = useSaveMutation('/api/v1/planning/targets', () =>
    setTarget({ metric_id: 'net_sales', grain: 'account', period_start: '', period_end: '', target_value: '' }),
  )
  const guardrailMutation = useSaveMutation('/api/v1/planning/guardrails', () =>
    setGuardrail({ metric_id: 'contribution_margin_after_ads', grain: 'account', min_value: '', effective_from: '' }),
  )
  const quarantineMutation = useSaveMutation('/api/v1/planning/quarantine', () =>
    setQuarantine({ batch_id: '', source_row: 1, reason_code: 'missing_cmv', payload: '{}' }),
  )

  const approve = useMutation({
    mutationFn: async (id: string) => api<unknown>(`/api/v1/planning/manual-entries/${id}/approve`, { method: 'POST' }),
    onSuccess: () => {
      setMessage('Custo aprovado para entrar nos cálculos.')
      queryClient.invalidateQueries(undefined, { cancelRefetch: false })
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao aprovar.'),
  })

  const resolve = useMutation({
    mutationFn: async ({ id, note }: { id: string; note: string }) =>
      api<unknown>(`/api/v1/planning/quarantine/${id}/resolve`, { method: 'POST', body: JSON.stringify({ note }) }),
    onSuccess: () => {
      setMessage('Quarentena resolvida.')
      queryClient.invalidateQueries(undefined, { cancelRefetch: false })
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao resolver.'),
  })

  const metricOptions = catalogs.data?.metric_ids ?? []
  const fieldLabel = (code: unknown) => catalogs.data?.manual_fields.find((f) => f.field_code === code)?.label_pt ?? String(code)
  const rows = entries.data ?? []
  const shown = rows.slice(0, 200)

  const submit = (event: FormEvent, action: () => void) => {
    event.preventDefault()
    action()
  }

  return (
    <div className="content plan-view">
      <header className="plan-hero">
        <div>
          <h2>Metas e histórico de custos</h2>
          <p>O que foi informado e quando, metas, alertas e linhas em quarentena.</p>
        </div>
      </header>

      <div className="plan-tabs" role="tablist" aria-label="Abas de contabilidade e custos">
        <button
          type="button"
          className={activeTab === 'costs' ? 'is-active' : ''}
          onClick={() => setActiveTab('costs')}
        >
          Histórico de custos
        </button>
        <button
          type="button"
          className={activeTab === 'targets' ? 'is-active' : ''}
          onClick={() => setActiveTab('targets')}
        >
          Metas e Alertas ({(targets.data?.length ?? 0) + (guardrails.data?.length ?? 0)})
        </button>
        <button
          type="button"
          className={activeTab === 'quarantine' ? 'is-active' : ''}
          onClick={() => setActiveTab('quarantine')}
        >
          Quarentena ({quarantineRows.data?.length ?? 0})
        </button>
      </div>

      {message && <Callout tone="info" title="Atualização">{message}</Callout>}
      {catalogs.isLoading && <Skeleton lines={3} />}
      {failedQuery && <ErrorState title="Parte do planejamento não carregou" error={failedQuery.error} onRetry={() => void failedQuery.refetch()} />}

      {activeTab === 'costs' && (
          <section className="plan-card">
            <div className="plan-card__head">
              <h2>Histórico dos custos informados <span>{rows.length > shown.length ? `as ${shown.length} mudanças mais recentes de ${rows.length}` : 'nada é apagado: valor trocado fica como substituído'}</span></h2>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Custo / Entidade</th>
                    <th>Campo</th>
                    <th>Tipo &amp; Justificativa</th>
                    <th>Valor</th>
                    <th>Vigência</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: C.n400 }}>
                        Nenhum custo informado. Informe em Financeiro › Custos e impacto.
                      </td>
                    </tr>
                  ) : (
                    shown.map((row) => {
                      return (
                        <tr key={String(row.entry_id)}>
                          <td>
                            <strong>{String(row.entity_id)}</strong>
                          </td>
                          <td>{fieldLabel(row.field_code)}</td>
                          <td>
                            {String(row.justification ?? row.entry_kind)}
                          </td>
                          <td>
                            <strong>
                              {String(row.unit ?? '') === 'percentage_points'
                                ? `${row.value}%`
                                : formatMoney(String(row.value), String(row.currency_code || 'BRL'))}
                            </strong>
                          </td>
                          <td>
                            {row.valid_from === '2000-01-01' ? 'Todo o histórico' : String(row.valid_from ?? '—')}
                            {row.period_end ? ` → ${String(row.period_end)}` : ' · Indeterminado'}
                          </td>
                          <td>
                            <span className={`cg-badge ${row.status === 'approved' ? 'cg-badge--positive' : 'cg-badge--warning'}`}>
                              {row.status === 'approved' ? 'Em uso' : row.status === 'superseded' ? 'Substituído' : 'Pendente'}
                            </span>
                          </td>
                          <td>
                            {row.status === 'pending_review' && (
                              <button
                                type="button"
                                className="plan-approve-btn"
                                onClick={() => approve.mutate(String(row.entry_id))}
                              >
                                <Check size={12} /> Aprovar
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
      )}

      {activeTab === 'targets' && (
        <div className="plan-grid">
          <section className="plan-card">
            <div className="plan-card__head"><h2>Metas</h2></div>
            <p className="mt-0 mb-4 text-sm text-muted">
              Estas metas são registros de acompanhamento e não mudam cálculos. A meta de faturamento que recalcula a verba de Ads fica em{' '}
              <Link to="/projecao">Projeção e meta</Link>.
            </p>
            <form onSubmit={(event) => submit(event, () => targetMutation.mutate(target))}>
              <label>
                <span>Métrica</span>
                <select value={target.metric_id} onChange={(e) => setTarget({ ...target, metric_id: e.target.value })}>
                  {metricOptions.map((id) => <option key={id} value={id}>{id}</option>)}
                </select>
              </label>
              <label>
                <span>Nível</span>
                <select value={target.grain} onChange={(e) => setTarget({ ...target, grain: e.target.value })}>
                  {GRAINS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                </select>
              </label>
              <label><span>Início</span><input type="date" value={target.period_start} onChange={(e) => setTarget({ ...target, period_start: e.target.value })} required /></label>
              <label><span>Fim</span><input type="date" value={target.period_end} onChange={(e) => setTarget({ ...target, period_end: e.target.value })} required /></label>
              <label><span>Valor alvo</span><input inputMode="decimal" value={target.target_value} onChange={(e) => setTarget({ ...target, target_value: e.target.value })} placeholder="50000.00" required /></label>
              <button type="submit" className="secondary-button"><Plus size={14} /> Criar meta</button>
            </form>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Métrica</th><th>Grão</th><th>Período</th><th>Valor</th><th aria-label="Ações" /></tr></thead>
                <tbody>
                  {(targets.data ?? []).map((row) => (
                    <PlanRow
                      key={String(row.target_id)} path={`/api/v1/planning/targets/${String(row.target_id)}`} field="target_value"
                      value={String(row.target_value)} name={`meta de ${String(row.metric_id)}`} onDone={setMessage}
                      before={[String(row.metric_id), String(row.grain), `${formatDate(String(row.period_start))} a ${formatDate(String(row.period_end))}`]}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="plan-card">
            <div className="plan-card__head"><h2>Regras de alerta (Guardrails)</h2></div>
            <form onSubmit={(event) => submit(event, () => guardrailMutation.mutate(guardrail))}>
              <label>
                <span>Métrica</span>
                <select value={guardrail.metric_id} onChange={(e) => setGuardrail({ ...guardrail, metric_id: e.target.value })}>
                  {metricOptions.map((id) => <option key={id} value={id}>{id}</option>)}
                </select>
              </label>
              <label><span>Mínimo</span><input inputMode="decimal" value={guardrail.min_value} onChange={(e) => setGuardrail({ ...guardrail, min_value: e.target.value })} placeholder="8.00" required /></label>
              <label><span>Vigente desde</span><input type="date" value={guardrail.effective_from} onChange={(e) => setGuardrail({ ...guardrail, effective_from: e.target.value })} required /></label>
              <button type="submit" className="secondary-button"><ShieldCheck size={14} /> Criar regra</button>
            </form>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Métrica</th><th>Grão</th><th>Vigência</th><th>Mínimo</th><th aria-label="Ações" /></tr></thead>
                <tbody>
                  {(guardrails.data ?? []).map((row) => (
                    <PlanRow
                      key={String(row.guardrail_id)} path={`/api/v1/planning/guardrails/${String(row.guardrail_id)}`} field="min_value"
                      value={String(row.min_value)} name={`regra de ${String(row.metric_id)}`} onDone={setMessage}
                      before={[String(row.metric_id), String(row.grain), formatDate(String(row.effective_from))]}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'quarantine' && (
        <section className="plan-card">
          <div className="plan-card__head">
            <h2>Dados em quarentena <span>linhas isoladas fora da análise</span></h2>
          </div>
          <form onSubmit={(event) => submit(event, () => quarantineMutation.mutate({ ...quarantine, payload: JSON.parse(quarantine.payload || '{}') }))}>
            <label><span>Arquivo / Lote</span><input value={quarantine.batch_id} onChange={(e) => setQuarantine({ ...quarantine, batch_id: e.target.value })} required /></label>
            <label><span>Linha</span><input type="number" value={quarantine.source_row} onChange={(e) => setQuarantine({ ...quarantine, source_row: Number(e.target.value) })} /></label>
            <label><span>Motivo</span><input value={quarantine.reason_code} onChange={(e) => setQuarantine({ ...quarantine, reason_code: e.target.value })} /></label>
            <label><span>Dados da linha (JSON)</span><input value={quarantine.payload} onChange={(e) => setQuarantine({ ...quarantine, payload: e.target.value })} /></label>
            <button type="submit" className="secondary-button"><Plus size={14} /> Separar linha</button>
          </form>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Arquivo / Lote</th><th>Linha</th><th>Motivo</th><th>Status</th><th>Criado</th><th></th></tr></thead>
              <tbody>
                {(quarantineRows.data ?? []).map((row) => (
                  <tr key={String(row.quarantine_id)}>
                    <td>{String(row.batch_id)}</td>
                    <td>{String(row.source_row)}</td>
                    <td>{String(row.reason_code)}</td>
                    <td>{String(row.status)}</td>
                    <td>{formatDateTime(String(row.created_at))}</td>
                    <td>
                      {row.status === 'pending' && (
                        <button type="button" className="plan-approve-btn" onClick={() => resolve.mutate({ id: String(row.quarantine_id), note: 'Corrigido pelo operador' })}>
                          <Check size={12} /> Resolver
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
