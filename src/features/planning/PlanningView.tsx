import { useMemo, useState, type FormEvent } from 'react'
import { useEscapeKey } from '../../lib/useEscapeKey'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Coins,
  Info,
  Plus,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react'
import { api } from '../../lib/api'
import { formatDateTime, formatMoney } from '../../lib/format'
import { Callout, SegmentedControl, Skeleton } from '../../design-system/primitives'
import { GeneralCostsTable } from './GeneralCostsTable'
import { SkuCostImport } from './SkuCostImport'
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

// fixo, variável e pontual = custos gerais com vigência por mês (entram no DRE do mês);
// sku = custo do produto por SKU (entrada manual com aprovação, entra no custo do produto).
type CostKind = 'fixo' | 'variavel' | 'pontual' | 'sku'

const CATEGORIES = [
  { id: 'Assinaturas', color: C.amber },
  { id: 'Aluguel e Infraestrutura', color: C.blue },
  { id: 'Funcionários', color: C.violet },
  { id: 'Contador / Fiscal', color: C.red },
  { id: 'Embalagens', color: C.green },
  { id: 'Frete / Logística', color: C.teal },
  { id: 'CMV / Produto', color: C.limeStrong },
  { id: 'Outros', color: C.n500 },
]

const GRAINS = [
  { id: 'account', label: 'Conta' },
  { id: 'category', label: 'Categoria' },
  { id: 'campaign', label: 'Campanha' },
  { id: 'ad', label: 'Anúncio' },
  { id: 'sku', label: 'SKU' },
]

const UNIT_LABELS: Record<string, string> = {
  currency_per_unit: 'valor por unidade',
  currency: 'valor',
  percentage_points: 'percentual',
  entity_reference: 'vínculo',
  currency_or_percentage: 'valor ou percentual',
  units: 'unidades',
}

function parseCostValue(text: string): string {
  const cleaned = text.replace(/R\$/gi, '').replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '').trim()
  return cleaned
}

export function PlanningView() {
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<'costs' | 'targets' | 'quarantine'>('costs')
  const [message, setMessage] = useState('')
  const [showCostModal, setShowCostModal] = useState(false)
  useEscapeKey(showCostModal, () => setShowCostModal(false))

  // Modal "Novo custo" state (Cargoos 2-step accordion)
  const [openStep, setOpenStep] = useState<1 | 2>(1)
  const [costKind, setCostKind] = useState<CostKind>('fixo')
  const [costCategory, setCostCategory] = useState('Assinaturas')
  const [costName, setCostName] = useState('')
  const [costFieldCode, setCostFieldCode] = useState('operating_overhead_cost')
  const [costEntityType, setCostEntityType] = useState('profile')
  const [costEntityId, setCostEntityId] = useState('loja_oficial')
  const [costValueText, setCostValueText] = useState('')
  const [validFrom, setValidFrom] = useState(() => new Date().toISOString().slice(0, 10))
  const [validUntil, setValidUntil] = useState('')
  const [fromMonth, setFromMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [untilMonth, setUntilMonth] = useState('')
  const [noEndDate, setNoEndDate] = useState(true)

  // Legacy/secondary forms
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
        queryClient.invalidateQueries()
      },
      onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao salvar.'),
    })

  const targetMutation = useSaveMutation('/api/v1/planning/targets', () =>
    setTarget({ metric_id: 'net_sales', grain: 'account', period_start: '', period_end: '', target_value: '' }),
  )
  const guardrailMutation = useSaveMutation('/api/v1/planning/guardrails', () =>
    setGuardrail({ metric_id: 'contribution_margin_after_ads', grain: 'account', min_value: '', effective_from: '' }),
  )
  const manualMutation = useSaveMutation('/api/v1/planning/manual-entries', () => {
    setCostName('')
    setCostValueText('')
    setShowCostModal(false)
    setOpenStep(1)
  })
  const generalCostMutation = useMutation({
    mutationFn: async (body: unknown) => api<unknown>('/api/v1/management/costs', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      setCostName('')
      setCostValueText('')
      setShowCostModal(false)
      setOpenStep(1)
      setMessage('Custo salvo. Ele entra no DRE de cada mês da vigência.')
      queryClient.invalidateQueries({ queryKey: ['general-costs'] })
      queryClient.invalidateQueries({ queryKey: ['period-dre'] })
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao salvar.'),
  })
  const quarantineMutation = useSaveMutation('/api/v1/planning/quarantine', () =>
    setQuarantine({ batch_id: '', source_row: 1, reason_code: 'missing_cmv', payload: '{}' }),
  )

  const approve = useMutation({
    mutationFn: async (id: string) => api<unknown>(`/api/v1/planning/manual-entries/${id}/approve`, { method: 'POST' }),
    onSuccess: () => {
      setMessage('Custo aprovado para entrar nos cálculos.')
      queryClient.invalidateQueries()
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao aprovar.'),
  })

  const resolve = useMutation({
    mutationFn: async ({ id, note }: { id: string; note: string }) =>
      api<unknown>(`/api/v1/planning/quarantine/${id}/resolve`, { method: 'POST', body: JSON.stringify({ note }) }),
    onSuccess: () => {
      setMessage('Quarentena resolvida.')
      queryClient.invalidateQueries()
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Falha ao resolver.'),
  })

  const metricOptions = catalogs.data?.metric_ids ?? []
  const fieldOptions = catalogs.data?.manual_fields ?? []
  const rows = useMemo(() => entries.data ?? [], [entries.data])

  const costStats = useMemo(() => {
    let monthlyFixed = 0
    let pending = 0
    for (const row of rows) {
      if (row.status === 'pending_review') pending += 1
      const isOverhead = row.field_code === 'operating_overhead_cost' || String(row.justification ?? '').includes('[Fixo]')
      if (isOverhead && row.status === 'approved') {
        const parsed = Number(row.value ?? 0)
        if (Number.isFinite(parsed)) monthlyFixed += parsed
      }
    }
    return {
      totalCount: rows.length,
      monthlyFixed: monthlyFixed.toFixed(2),
      pending,
    }
  }, [rows])

  const parsedModalValue = parseCostValue(costValueText)
  const modalValueValid = parsedModalValue !== '' && Number(parsedModalValue) >= 0 && !Number.isNaN(Number(parsedModalValue))
  const modalNameValid = costName.trim().length > 0 || (costKind === 'sku' && costEntityId.trim().length > 0)
  const missingFields = [
    ...(!modalNameValid ? ['Nome'] : []),
    ...(!modalValueValid ? ['Valor'] : []),
  ]

  const handleOpenNewCost = () => {
    setOpenStep(1)
    setCostKind('fixo')
    setCostCategory('Assinaturas')
    setCostName('')
    setCostFieldCode('operating_overhead_cost')
    setCostEntityType('profile')
    setCostEntityId('loja_oficial')
    setCostValueText('')
    setNoEndDate(true)
    setFromMonth(new Date().toISOString().slice(0, 7))
    setUntilMonth('')
    setShowCostModal(true)
  }

  const handleKindChange = (nextKind: CostKind) => {
    setCostKind(nextKind)
    if (nextKind === 'sku') {
      setCostFieldCode('sku_unit_cost')
      setCostEntityType('sku')
      setCostEntityId('')
    } else {
      setCostFieldCode('operating_overhead_cost')
      setCostEntityType('profile')
      setCostEntityId('loja_oficial')
    }
  }

  const handleSaveCostModal = () => {
    if (missingFields.length > 0) return
    if (costKind !== 'sku') {
      generalCostMutation.mutate({
        name: costName.trim(),
        kind: costKind,
        category: costCategory,
        amount: parsedModalValue,
        valid_from: fromMonth,
        valid_to: costKind === 'pontual' || noEndDate || !untilMonth ? null : untilMonth,
      })
      return
    }
    const kindLabel = 'Produto (SKU)'
    const resolvedEntityId =
      costKind === 'sku'
        ? costEntityId.trim() || costName.trim()
        : costEntityType === 'category'
          ? costCategory
          : 'loja_oficial'
    manualMutation.mutate({
      entity_type: costEntityType,
      entity_id: resolvedEntityId,
      field_code: costFieldCode,
      value: parsedModalValue,
      currency_code: 'BRL',
      valid_from: validFrom,
      period_end: !noEndDate && validUntil ? validUntil : null,
      justification: `[${kindLabel}] ${costCategory} — ${costName.trim() || resolvedEntityId}`,
      entry_kind: 'supplement',
    })
  }

  const submit = (event: FormEvent, action: () => void) => {
    event.preventDefault()
    action()
  }

  return (
    <div className="content plan-view">
      <header className="plan-hero">
        <div>
          <h2>Custos gerais</h2>
          <p>Gerencie despesas fixas, custos unitários de SKU, metas e dados pendentes de aprovação.</p>
        </div>
        <div className="plan-hero__actions">
          <button type="button" className="primary-button" onClick={handleOpenNewCost}>
            <Plus size={15} /> Novo custo
          </button>
        </div>
      </header>

      <div className="plan-tabs" role="tablist" aria-label="Abas de contabilidade e custos">
        <button
          type="button"
          className={activeTab === 'costs' ? 'is-active' : ''}
          onClick={() => setActiveTab('costs')}
        >
          Custos gerais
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
        <>
          <SkuCostImport />
          <GeneralCostsTable />
          <section className="plan-summary-grid">
            <article className="plan-summary-card">
              <div className="plan-summary-card__head">
                <span>Custos cadastrados</span>
                <Info size={14} />
              </div>
              <strong>{costStats.totalCount}</strong>
              <small>Registros auditáveis no período ativo</small>
            </article>
            <article className="plan-summary-card">
              <div className="plan-summary-card__head">
                <span>Fixo aprovado (entradas antigas)</span>
                <Info size={14} />
              </div>
              <strong>{formatMoney(costStats.monthlyFixed, 'BRL')}</strong>
              <small>Recorrente todo mês após aprovação</small>
            </article>
            <article className="plan-summary-card">
              <div className="plan-summary-card__head">
                <span>Aguardando aprovação</span>
                <Info size={14} />
              </div>
              <strong>{costStats.pending}</strong>
              <small>Entradas manuais exigem aprovação humana</small>
            </article>
          </section>

          <section className="plan-card">
            <div className="plan-card__head">
              <h2>Custo do produto e entradas manuais <span>com aprovação humana; custos lançados antes da vigência por mês aparecem aqui</span></h2>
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
                        Nenhum custo cadastrado. Clique em <strong>+ Novo custo</strong> para adicionar despesas fixas ou CMV por SKU.
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => {
                      const cat = CATEGORIES.find((c) => String(row.justification ?? '').includes(c.id))
                      return (
                        <tr key={String(row.entry_id)}>
                          <td>
                            <strong>{String(row.entity_id)}</strong>
                          </td>
                          <td>{String(row.field_code)}</td>
                          <td>
                            {cat && <span className="cg-cat-dot" style={{ background: cat.color }} />}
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
                            {String(row.valid_from ?? '—')}
                            {row.period_end ? ` → ${String(row.period_end)}` : ' · Indeterminado'}
                          </td>
                          <td>
                            <span className={`cg-badge ${row.status === 'approved' ? 'cg-badge--positive' : 'cg-badge--warning'}`}>
                              {row.status === 'approved' ? 'Aprovado' : 'Pendente'}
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
        </>
      )}

      {activeTab === 'targets' && (
        <div className="plan-grid">
          <section className="plan-card">
            <div className="plan-card__head"><h2>Metas</h2></div>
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
                <thead><tr><th>Métrica</th><th>Grão</th><th>Período</th><th>Valor</th></tr></thead>
                <tbody>
                  {(targets.data ?? []).map((row) => (
                    <tr key={String(row.target_id)}>
                      <td>{String(row.metric_id)}</td>
                      <td>{String(row.grain)}</td>
                      <td>{String(row.period_start)} a {String(row.period_end)}</td>
                      <td>{String(row.target_value)}</td>
                    </tr>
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
                <thead><tr><th>Métrica</th><th>Grão</th><th>Mínimo</th><th>Vigência</th></tr></thead>
                <tbody>
                  {(guardrails.data ?? []).map((row) => (
                    <tr key={String(row.guardrail_id)}>
                      <td>{String(row.metric_id)}</td>
                      <td>{String(row.grain)}</td>
                      <td>{String(row.min_value)}</td>
                      <td>{String(row.effective_from)}</td>
                    </tr>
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

      {showCostModal && (
        <div className="cg-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="novo-custo-title">
          <div className="cg-modal">
            <div className="cg-modal__head">
              <h2 id="novo-custo-title">Novo custo</h2>
              <button type="button" className="cg-modal__close" onClick={() => setShowCostModal(false)} aria-label="Fechar modal">
                <X size={16} />
              </button>
            </div>

            <div className="cg-modal__body">
              <div className="cg-accordion">
                <button
                  type="button"
                  className="cg-accordion__trigger"
                  onClick={() => setOpenStep(openStep === 1 ? 2 : 1)}
                >
                  <span className="cg-accordion__title">
                    <Tag size={15} /> Tipo e categoria
                  </span>
                  <span className="cg-accordion__status">
                    <span className={`cg-step-pill ${modalNameValid ? 'is-done' : ''}`}>
                      {modalNameValid ? 'Concluído' : 'Em andamento'}
                    </span>
                    {openStep === 1 ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </span>
                </button>
                {openStep === 1 && (
                  <div className="cg-accordion__content">
                    <div className="cg-modal-row">
                      <div className="cg-modal-field">
                        <span>Tipo de custo <em>*</em></span>
                        <SegmentedControl
                          ariaLabel="Tipo de custo"
                          value={costKind}
                          onChange={handleKindChange}
                          options={[
                            { value: 'fixo', label: 'Fixo' },
                            { value: 'variavel', label: 'Variável' },
                            { value: 'pontual', label: 'Pontual' },
                            { value: 'sku', label: 'Produto (SKU)' },
                          ]}
                        />
                      </div>
                      <label className="cg-modal-field">
                        <span>Categoria <em>*</em></span>
                        <select value={costCategory} onChange={(e) => setCostCategory(e.target.value)}>
                          {CATEGORIES.map((c) => (
                            <option key={c.id} value={c.id}>{c.id}</option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {costKind === 'sku' && (
                      <div className="cg-modal-row">
                        <label className="cg-modal-field">
                          <span>Campo semântico <em>*</em></span>
                          <select
                            value={costFieldCode}
                            onChange={(e) => {
                              const nextCode = e.target.value
                              setCostFieldCode(nextCode)
                              const f = fieldOptions.find((item) => item.field_code === nextCode)
                              if (f?.entity_types?.length) setCostEntityType(f.entity_types[0])
                            }}
                          >
                            {fieldOptions.map((f) => (
                              <option key={f.field_code} value={f.field_code}>
                                {f.label_pt} ({UNIT_LABELS[f.unit ?? ''] ?? f.unit ?? ''})
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="cg-modal-field">
                          <span>{costEntityType === 'profile' ? 'Perfil' : 'SKU / Anúncio'} <em>*</em></span>
                          <input
                            value={costEntityId}
                            onChange={(e) => setCostEntityId(e.target.value)}
                            placeholder="Ex: SKU-123 ou MLB..."
                          />
                        </label>
                      </div>
                    )}

                    <label className="cg-modal-field">
                      <span>Nome do custo <em>*</em></span>
                      <input
                        value={costName}
                        onChange={(e) => setCostName(e.target.value)}
                        placeholder="Ex: Aluguel da loja, Contador, Sistema de nota"
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="cg-accordion">
                <button
                  type="button"
                  className="cg-accordion__trigger"
                  onClick={() => setOpenStep(openStep === 2 ? 1 : 2)}
                >
                  <span className="cg-accordion__title">
                    <Coins size={15} /> Valor e vigência
                  </span>
                  <span className="cg-accordion__status">
                    <span className={`cg-step-pill ${modalValueValid ? 'is-done' : ''}`}>
                      {modalValueValid ? 'Concluído' : 'Em andamento'}
                    </span>
                    {openStep === 2 ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </span>
                </button>
                {openStep === 2 && (
                  <div className="cg-accordion__content">
                    <label className="cg-modal-field">
                      <span>Valor <em>*</em></span>
                      <input
                        value={costValueText}
                        onChange={(e) => setCostValueText(e.target.value)}
                        inputMode="decimal"
                        placeholder="R$ 0,00"
                      />
                    </label>

                    {costKind !== 'sku' ? (
                    <div className="cg-modal-row">
                      <label className="cg-modal-field">
                        <span>A partir de <em>*</em></span>
                        <input type="month" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} />
                      </label>
                      {costKind !== 'pontual' && (
                        <div className="cg-modal-field">
                          <div className="cg-end-label">
                            <span>Até</span>
                            <label className="cg-sem-fim">
                              <input type="checkbox" checked={noEndDate} onChange={(e) => setNoEndDate(e.target.checked)} />
                              <span>Sem fim</span>
                            </label>
                          </div>
                          <input type="month" disabled={noEndDate} min={fromMonth} value={noEndDate ? '' : untilMonth}
                            onChange={(e) => setUntilMonth(e.target.value)} />
                        </div>
                      )}
                    </div>
                    ) : (
                    <div className="cg-modal-row">
                      <label className="cg-modal-field">
                        <span>A partir de <em>*</em></span>
                        <input
                          type="date"
                          value={validFrom}
                          onChange={(e) => setValidFrom(e.target.value)}
                        />
                      </label>
                      <div className="cg-modal-field">
                        <div className="cg-end-label">
                          <span>Até</span>
                          <label className="cg-sem-fim">
                            <input
                              type="checkbox"
                              checked={noEndDate}
                              onChange={(e) => setNoEndDate(e.target.checked)}
                            />
                            <span>Sem fim</span>
                          </label>
                        </div>
                        <input
                          type="date"
                          disabled={noEndDate}
                          value={noEndDate ? '' : validUntil}
                          placeholder="Sem data de término"
                          onChange={(e) => setValidUntil(e.target.value)}
                        />
                      </div>
                    </div>
                    )}

                    <div className="cg-modal-info">
                      <Info size={14} />
                      <span>
                        {costKind === 'fixo'
                          ? 'Esse custo é deduzido todo mês, até você desativar na tabela.'
                          : costKind === 'variavel'
                            ? 'O valor vale todo mês até você informar outro, a partir do mês em que mudar.'
                            : costKind === 'pontual'
                              ? 'Esse custo entra só no mês de início.'
                              : 'Custo do produto por SKU: entra no custo do produto depois da aprovação.'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="cg-modal__foot">
              {missingFields.length > 0 && (
                <span className="cg-modal__missing">
                  <Info size={13} /> Falta preencher: {missingFields.join(', ')}.
                </span>
              )}
              <div className="cg-modal__actions">
                <button type="button" className="secondary-button" onClick={() => setShowCostModal(false)}>
                  Cancelar
                </button>
                {openStep === 1 ? (
                  <button type="button" className="primary-button" onClick={() => setOpenStep(2)}>
                    Próximo
                  </button>
                ) : (
                  <button
                    type="button"
                    className="primary-button"
                    disabled={missingFields.length > 0 || manualMutation.isPending || generalCostMutation.isPending}
                    onClick={handleSaveCostModal}
                  >
                    {manualMutation.isPending || generalCostMutation.isPending ? 'Salvando…' : 'Salvar custo'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
