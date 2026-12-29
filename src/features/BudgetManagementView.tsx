import { RecordActions } from '../design-system/RecordActions'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, ArrowLeftRight, Plus, RefreshCw, WalletCards } from 'lucide-react'
import { AllocationRecommendation } from './budget/AllocationRecommendation'
import { DataContextBar, type CompanyContext } from '../design-system/DataContextBar'
import { api } from '../lib/api'
import { formatDate, formatMoney, formatPercent } from '../lib/format'

type Workspace = { workspace_id: string; name: string }
type Pool = { id: string; workspace_id: string; profile_id: string; name: string; total_amount: string; currency: string; period_start: string | null; period_end: string | null; status: string }
type Plan = { id: string; budget_pool_id: string; version: number; total_allocated: string; period_start: string; period_end: string; currency: string; status: string; approved_by: string | null }
type CampaignAllocation = { allocation_type: 'campaign'; id: string; budget_plan_id: string; campaign_id: string; allocated_amount: string; reserved_amount: string; currency: string; status: string }
type AdAllocation = { allocation_type: 'ad'; id: string; campaign_allocation_id: string; listing_id: string; ad_group_id: string | null; allocated_amount: string; currency: string; status: string }
type CampaignSummary = { campaign_id: string; campaign_name: string; allocated_amount: string; suballocated_amount: string; unsuballocated_amount: string; effective_spend: string; remaining_balance: string; percent_consumed: string | null; currency: string; over_allocation: boolean; pacing: { status: string; pacing_percent: string | null; projected_spend: string | null; projected_over_allocation: boolean | null } | null }
type PoolSummary = { pool_id: string; name: string; currency: string; funded_amount: string; planned_amount: string; allocated_amount: string; reserved_amount: string; unplanned_amount: string; effective_spend: string; remaining_balance: string; has_approved_plan: boolean; over_allocation_campaigns: string[]; campaigns: CampaignSummary[]; data_as_of: string }
type LedgerEntry = { id: string; entry_type: string; amount: string; currency: string; occurred_at: string; created_by: string; campaign_id: string | null; idempotency_key: string; notes: string }
type SpendRecord = { id: string; campaign_allocation_id: string; ad_allocation_id: string | null; scope: string; listing_id: string | null; amount: string; currency: string; spend_date: string; recorded_by: string; notes: string }
type MutationInput = { path: string; body: Record<string, unknown>; idempotencyScope?: string }
type BudgetAnalysisContext = { currency_code?: string | null; period_start?: string | null; period_end?: string | null; data_origin?: string | null; updated_at?: string | null }
type Props = { analyses: BudgetAnalysisContext[]; company?: CompanyContext | null }

const params = (values: Record<string, string | undefined>): string => {
  const search = new URLSearchParams()
  Object.entries(values).forEach(([key, value]) => { if (value) search.set(key, value) })
  return search.toString()
}
const decimalForApi = (value: string): string => {
  const trimmed = value.trim().replace(/\s/g, '')
  return trimmed.includes(',') ? trimmed.replace(/\./g, '').replace(',', '.') : trimmed
}

export function BudgetManagementView({ analyses, company }: Props) {
  const queryClient = useQueryClient()
  const idempotencyKeys = useRef(new Map<string, string>())
  const [workspaceId, setWorkspaceId] = useState('')
  const [profileInput, setProfileInput] = useState('')
  const [poolId, setPoolId] = useState('')
  const [planId, setPlanId] = useState('')
  const [campaignAllocationId, setCampaignAllocationId] = useState('')
  const [poolForm, setPoolForm] = useState({ name: 'Orçamento de Ads', total_amount: '', currency: '', period_start: '', period_end: '' })
  const [planAmount, setPlanAmount] = useState('')
  const [planPeriod, setPlanPeriod] = useState({ period_start: '', period_end: '' })
  const [campaignForm, setCampaignForm] = useState({ campaign_id: '', amount: '' })
  const [adForm, setAdForm] = useState({ listing_id: '', ad_group_id: '', amount: '' })
  const [spendForm, setSpendForm] = useState({ amount: '', spend_date: '', notes: '' })
  const [transferForm, setTransferForm] = useState({ target_campaign_id: '', amount: '', reason: 'Remanejamento de verba' })
  const [releaseForm, setReleaseForm] = useState({ amount: '', reason: 'Liberação de verba não consumida' })

  const workspaces = useQuery({ queryKey: ['budget-manager', 'workspaces'], queryFn: async () => (await api<{ items: Workspace[] }>('/api/v1/auth/workspaces')).items })
  const availableWorkspaces = workspaces.data ?? []
  const activeWorkspaceId = workspaceId || availableWorkspaces.find((item) => item.workspace_id === company?.workspace_id)?.workspace_id || availableWorkspaces[0]?.workspace_id || ''
  const profileId = profileInput || (company?.workspace_id === activeWorkspaceId ? company.profile_id ?? '' : '')
  const poolCurrency = poolForm.currency || company?.currency_code || 'BRL'

  const pools = useQuery({
    queryKey: ['budget-manager', 'pools', activeWorkspaceId], enabled: Boolean(activeWorkspaceId),
    queryFn: async () => (await api<{ items: Pool[] }>(`/api/v1/advertising/budgets/pools?${params({ workspace_id: activeWorkspaceId })}`)).items,
  })
  const availablePools = pools.data ?? []
  const activePoolId = availablePools.some((pool) => pool.id === poolId) ? poolId : availablePools[0]?.id ?? ''
  const selectedPool = availablePools.find((pool) => pool.id === activePoolId)

  const plans = useQuery({
    queryKey: ['budget-manager', 'plans', activeWorkspaceId, activePoolId], enabled: Boolean(activeWorkspaceId && activePoolId),
    queryFn: async () => (await api<{ items: Plan[] }>(`/api/v1/advertising/budgets/plans?${params({ workspace_id: activeWorkspaceId, budget_pool_id: activePoolId })}`)).items,
  })
  const availablePlans = plans.data ?? []
  const approvedPlans = availablePlans.filter((plan) => plan.status === 'approved')
  const latestPlan = [...approvedPlans].sort((left, right) => right.version - left.version)[0]
  const activePlanId = approvedPlans.some((plan) => plan.id === planId) ? planId : latestPlan?.id ?? ''

  const campaignAllocations = useQuery({
    queryKey: ['budget-manager', 'allocations', activeWorkspaceId, activePlanId], enabled: Boolean(activeWorkspaceId && activePlanId),
    queryFn: async () => (await api<{ items: CampaignAllocation[] }>(`/api/v1/advertising/budgets/allocations?${params({ workspace_id: activeWorkspaceId, budget_plan_id: activePlanId })}`)).items,
  })
  const availableCampaignAllocations = campaignAllocations.data ?? []
  const activeCampaignAllocationId = availableCampaignAllocations.some((item) => item.id === campaignAllocationId) ? campaignAllocationId : availableCampaignAllocations[0]?.id ?? ''

  const adAllocations = useQuery({
    queryKey: ['budget-manager', 'ad-allocations', activeWorkspaceId, activeCampaignAllocationId], enabled: Boolean(activeWorkspaceId && activeCampaignAllocationId),
    queryFn: async () => (await api<{ items: AdAllocation[] }>(`/api/v1/advertising/budgets/allocations?${params({ workspace_id: activeWorkspaceId, campaign_allocation_id: activeCampaignAllocationId })}`)).items,
  })
  const poolSummary = useQuery({
    queryKey: ['budget-manager', 'summary', activeWorkspaceId, activePoolId], enabled: Boolean(activeWorkspaceId && activePoolId),
    queryFn: async () => {
      const response = await api<{ as_of: string; pools: Array<Omit<PoolSummary, 'data_as_of'>> }>(`/api/v1/advertising/budgets/summary?${params({ workspace_id: activeWorkspaceId, pool_id: activePoolId })}`)
      return response.pools[0] ? { ...response.pools[0], data_as_of: response.as_of } : null
    },
  })
  const ledger = useQuery({
    queryKey: ['budget-manager', 'ledger', activeWorkspaceId, activePoolId], enabled: Boolean(activeWorkspaceId && activePoolId),
    queryFn: async () => (await api<{ items: LedgerEntry[] }>(`/api/v1/advertising/budgets/ledger?${params({ workspace_id: activeWorkspaceId, pool_id: activePoolId })}`)).items,
  })
  const spend = useQuery({
    queryKey: ['budget-manager', 'spend', activeWorkspaceId, activeCampaignAllocationId], enabled: Boolean(activeWorkspaceId && activeCampaignAllocationId),
    queryFn: async () => (await api<{ items: SpendRecord[] }>(`/api/v1/advertising/budgets/spend?${params({ workspace_id: activeWorkspaceId, campaign_allocation_id: activeCampaignAllocationId })}`)).items,
  })

  const mutation = useMutation({
    mutationFn: ({ path, body }: MutationInput) => api<unknown>(path, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (_data, input) => {
      if (input.idempotencyScope) idempotencyKeys.current.delete(input.idempotencyScope)
      queryClient.invalidateQueries({ queryKey: ['budget-manager'] }, { cancelRefetch: false })
    },
  })
  const idempotencyKey = (scope: string): string => {
    const current = idempotencyKeys.current.get(scope)
    if (current) return current
    const next = crypto.randomUUID()
    idempotencyKeys.current.set(scope, next)
    return next
  }
  const submit = (event: FormEvent<HTMLFormElement>, input: MutationInput) => { event.preventDefault(); mutation.mutate(input) }
  const createPool = (event: FormEvent<HTMLFormElement>) => submit(event, {
    path: '/api/v1/advertising/budgets/pools', idempotencyScope: 'pool',
    body: { ...poolForm, total_amount: decimalForApi(poolForm.total_amount), currency: poolCurrency.trim().toUpperCase(), workspace_id: activeWorkspaceId, profile_id: profileId.trim(), idempotency_key: idempotencyKey('pool') },
  })
  const createPlan = (event: FormEvent<HTMLFormElement>) => {
    if (!selectedPool) return
    const version = Math.max(0, ...(plans.data ?? []).map((plan) => plan.version)) + 1
    submit(event, { path: '/api/v1/advertising/budgets/plans', idempotencyScope: 'plan', body: {
      budget_pool_id: selectedPool.id, version, period_start: selectedPool.period_start ?? planPeriod.period_start, period_end: selectedPool.period_end ?? planPeriod.period_end,
      total_allocated: decimalForApi(planAmount), currency: selectedPool.currency, idempotency_key: idempotencyKey('plan'),
    } })
  }
  const allocateCampaign = (event: FormEvent<HTMLFormElement>) => submit(event, {
    path: '/api/v1/advertising/budgets/allocations', idempotencyScope: 'campaign',
    body: { allocation_type: 'campaign', budget_plan_id: activePlanId, campaign_id: campaignForm.campaign_id.trim(), amount: decimalForApi(campaignForm.amount), currency: selectedPool?.currency ?? 'BRL', idempotency_key: idempotencyKey('campaign') },
  })
  const allocateAd = (event: FormEvent<HTMLFormElement>) => submit(event, {
    path: '/api/v1/advertising/budgets/allocations', idempotencyScope: 'ad',
    body: { allocation_type: 'ad', campaign_allocation_id: activeCampaignAllocationId, listing_id: adForm.listing_id.trim(), ad_group_id: adForm.ad_group_id.trim() || null, amount: decimalForApi(adForm.amount), currency: selectedPool?.currency ?? 'BRL', idempotency_key: idempotencyKey('ad') },
  })
  const recordSpend = (event: FormEvent<HTMLFormElement>) => {
    const adId = (event.currentTarget.elements.namedItem('ad_allocation_id') as HTMLSelectElement | null)?.value || null
    submit(event, { path: '/api/v1/advertising/budgets/spend', idempotencyScope: 'spend', body: {
      campaign_allocation_id: activeCampaignAllocationId, ad_allocation_id: adId, scope: adId ? 'ad' : 'campaign_unallocated',
      amount: decimalForApi(spendForm.amount), spend_date: spendForm.spend_date, currency: selectedPool?.currency ?? 'BRL', notes: spendForm.notes.trim(), idempotency_key: idempotencyKey('spend'),
    } })
  }
  const transfer = (event: FormEvent<HTMLFormElement>) => submit(event, {
    path: `/api/v1/advertising/budgets/allocations/${activeCampaignAllocationId}/transfer`, idempotencyScope: 'transfer',
    body: { target_campaign_id: transferForm.target_campaign_id, amount: decimalForApi(transferForm.amount), reason: transferForm.reason, idempotency_key: idempotencyKey('transfer') },
  })
  const release = (event: FormEvent<HTMLFormElement>) => submit(event, {
    path: `/api/v1/advertising/budgets/allocations/${activeCampaignAllocationId}/release`, idempotencyScope: 'release',
    body: { amount: decimalForApi(releaseForm.amount), reason: releaseForm.reason, idempotency_key: idempotencyKey('release') },
  })

  const current = poolSummary.data
  const readError = [workspaces, pools, plans, poolSummary, campaignAllocations, adAllocations, ledger, spend].find((query) => query.isError)
  const errorText = readError?.error instanceof Error ? readError.error.message : 'Falha ao consultar o orçamento.'
  const mutationText = mutation.error instanceof Error ? mutation.error.message : 'A operação não foi concluída.'
  const currency = selectedPool?.currency ?? company?.currency_code ?? 'BRL'
  const field = (label: string, child: ReactNode) => <label><span>{label}</span>{child}</label>

  return <div className="content">
    <DataContextBar analyses={analyses} company={company} />
    <section className="budget-manager-toolbar">
      <div><span>GESTÃO INTERNA DE ADS</span><h2>Planeje e acompanhe a verba por campanha</h2><p>Este ledger controla orçamento interno; nenhuma ação altera campanhas ou verba na conta do Mercado Livre.</p></div>
      <div className="budget-manager-scope">
        {field('Workspace autorizado', <select value={activeWorkspaceId} onChange={(event) => { setWorkspaceId(event.target.value); setPoolId(''); setPlanId(''); setCampaignAllocationId(''); if (event.target.value !== company?.workspace_id) setProfileInput('') }} disabled={workspaces.isLoading}>{availableWorkspaces.map((workspace) => <option key={workspace.workspace_id} value={workspace.workspace_id}>{workspace.name} · {workspace.workspace_id}</option>)}</select>)}
        {field('Envelope', <select value={activePoolId} onChange={(event) => { setPoolId(event.target.value); setPlanId(''); setCampaignAllocationId('') }} disabled={!pools.data?.length}><option value="">Selecione</option>{availablePools.map((pool) => <option key={pool.id} value={pool.id}>{pool.name} · {pool.currency}</option>)}</select>)}
        <button type="button" className="secondary-button" onClick={() => queryClient.invalidateQueries({ queryKey: ['budget-manager'] }, { cancelRefetch: false })}><RefreshCw size={14} /> Atualizar</button>
      </div>
    </section>
    {readError && <div className="budget-manager-alert error"><AlertCircle size={16} />{errorText}</div>}
    {mutation.isError && <div className="budget-manager-alert error"><AlertCircle size={16} />{mutationText}</div>}
    {mutation.isSuccess && <div className="budget-manager-alert success">Operação registrada; saldo e ledger atualizados.</div>}
    {workspaces.data?.length === 0 && <div className="budget-manager-alert warning">Nenhum workspace autorizado está disponível.</div>}

    <section className="kpi-grid">
      <article className="kpi-card"><div className="kpi-label">Envelope aprovado</div><div className="kpi-value">{current ? formatMoney(current.funded_amount, currency) : '—'}</div></article>
      <article className="kpi-card"><div className="kpi-label">Plano vigente</div><div className="kpi-value">{current ? formatMoney(current.planned_amount, currency) : '—'}</div></article>
      <article className="kpi-card"><div className="kpi-label">Alocado / reservado</div><div className="kpi-value">{current ? formatMoney(current.allocated_amount, currency) : '—'}</div><div className="budget-manager-small">Reservado: {current ? formatMoney(current.reserved_amount, currency) : '—'}</div></article>
      <article className="kpi-card"><div className="kpi-label">Gasto efetivo registrado</div><div className="kpi-value">{current ? formatMoney(current.effective_spend, currency) : '—'}</div><div className="budget-manager-small">Saldo: {current ? formatMoney(current.remaining_balance, currency) : '—'}</div></article>
    </section>

    <AllocationRecommendation workspaceId={activeWorkspaceId} profileId={profileId} poolId={activePoolId || undefined} currency={currency} />

    {selectedPool && <section className="budget-manager-panel panel">
      <div className="budget-manager-heading"><div><h3>Corrigir envelope</h3><p>{selectedPool.name}: {formatMoney(selectedPool.total_amount, currency)} aprovados. Reduzir abaixo do plano vigente não é permitido; arquivar tira das telas e mantém o razão.</p></div>
        <RecordActions key={selectedPool.id} path={`/api/v1/advertising/budgets/pools/${selectedPool.id}`} field="total_amount" value={selectedPool.total_amount} name={`verba do envelope ${selectedPool.name}`} />
      </div>
    </section>}

    {current && <section className="budget-manager-panel panel">
      <div className="budget-manager-heading"><div><h3>{current.name}</h3><p>Posição em {formatDate(current.data_as_of)} · valores em {currency}</p></div><span className={`budget-manager-badge ${current.has_approved_plan ? '' : 'warning'}`}>{current.has_approved_plan ? 'Plano vigente' : 'Sem plano aprovado'}</span></div>
      <div className="budget-manager-metrics"><span>Não planejado <strong>{formatMoney(current.unplanned_amount, currency)}</strong></span><span>Campanhas acima do limite <strong>{current.over_allocation_campaigns.length}</strong></span><span>Versão selecionada <strong>{availablePlans.find((plan) => plan.id === activePlanId)?.version ?? '—'}</strong></span></div>
    </section>}

    <section className="budget-manager-actions">
      <details className="budget-manager-panel panel" open><summary><span><Plus size={15} /> Criar envelope</span></summary>
        <form className="budget-manager-form" onSubmit={createPool}>
          {field('Nome do envelope', <input required value={poolForm.name} onChange={(event) => setPoolForm({ ...poolForm, name: event.target.value })} />)}
          {field('Profile ID', <input required value={profileId} onChange={(event) => setProfileInput(event.target.value)} />)}
          {field('Valor aprovado', <input required inputMode="decimal" placeholder="0,00" value={poolForm.total_amount} onChange={(event) => setPoolForm({ ...poolForm, total_amount: event.target.value })} />)}
          {field('Moeda ISO', <input required maxLength={3} pattern="[A-Za-z]{3}" placeholder="BRL" value={poolCurrency} onChange={(event) => setPoolForm({ ...poolForm, currency: event.target.value.toUpperCase() })} />)}
          {field('Início', <input required type="date" value={poolForm.period_start} onChange={(event) => setPoolForm({ ...poolForm, period_start: event.target.value })} />)}
          {field('Fim', <input required type="date" value={poolForm.period_end} onChange={(event) => setPoolForm({ ...poolForm, period_end: event.target.value })} />)}
          <button className="primary-button" disabled={mutation.isPending || !activeWorkspaceId || !profileId}><Plus size={14} /> Criar envelope</button>
        </form>
      </details>

      <details className="budget-manager-panel panel" open><summary><span><WalletCards size={15} /> Criar plano</span></summary>
        <form className="budget-manager-form" onSubmit={createPlan}>
          {field('Valor planejado', <input required inputMode="decimal" placeholder="0,00" value={planAmount} onChange={(event) => setPlanAmount(event.target.value)} />)}
          {field('Moeda', <input readOnly value={selectedPool?.currency ?? 'Selecione um envelope'} />)}
          {field('Início do plano', <input required type="date" value={selectedPool?.period_start ?? planPeriod.period_start} onChange={(event) => setPlanPeriod({ ...planPeriod, period_start: event.target.value })} disabled={Boolean(selectedPool?.period_start)} />)}
          {field('Fim do plano', <input required type="date" value={selectedPool?.period_end ?? planPeriod.period_end} onChange={(event) => setPlanPeriod({ ...planPeriod, period_end: event.target.value })} disabled={Boolean(selectedPool?.period_end)} />)}
          <p className="budget-manager-note">A próxima versão fica aprovada pelo operador atual e substitui a versão anterior. A vigência respeita os limites do envelope.</p>
          <button className="primary-button" disabled={mutation.isPending || !selectedPool}><Plus size={14} /> Criar plano</button>
        </form>
        <div className="budget-manager-list">{(plans.data ?? []).map((plan) => <div key={plan.id}><span>v{plan.version} · {formatDate(plan.period_start)} a {formatDate(plan.period_end)} · {plan.approved_by ?? 'sem autor'}</span><strong>{formatMoney(plan.total_allocated, plan.currency)} · {plan.status}</strong></div>)}</div>
      </details>

      <details className="budget-manager-panel panel" open><summary><span><Plus size={15} /> Alocar por campanha</span></summary>
        <form className="budget-manager-form" onSubmit={allocateCampaign}>
          {field('Plano', <select required value={activePlanId} onChange={(event) => setPlanId(event.target.value)}><option value="">Selecione</option>{approvedPlans.map((plan) => <option key={plan.id} value={plan.id}>v{plan.version} · aprovado</option>)}</select>)}
          {field('Campaign ID', <input required value={campaignForm.campaign_id} onChange={(event) => setCampaignForm({ ...campaignForm, campaign_id: event.target.value })} />)}
          {field('Valor', <input required inputMode="decimal" placeholder="0,00" value={campaignForm.amount} onChange={(event) => setCampaignForm({ ...campaignForm, amount: event.target.value })} />)}
          <button className="primary-button" disabled={mutation.isPending || !activePlanId}><Plus size={14} /> Alocar</button>
        </form>
        <div className="budget-manager-list">{availableCampaignAllocations.map((allocation) => <button type="button" className={allocation.id === activeCampaignAllocationId ? 'selected' : ''} key={allocation.id} onClick={() => setCampaignAllocationId(allocation.id)}><span>{allocation.campaign_id} · {allocation.status}</span><strong>{formatMoney(allocation.allocated_amount, allocation.currency)}</strong></button>)}</div>
        {activeCampaignAllocationId && <RecordActions key={activeCampaignAllocationId} path={`/api/v1/advertising/budgets/allocations/${activeCampaignAllocationId}`} name={`alocação de ${availableCampaignAllocations.find((item) => item.id === activeCampaignAllocationId)?.campaign_id ?? ''}`} removeLabel="Remover" />}
      </details>

      <details className="budget-manager-panel panel"><summary><span><Plus size={15} /> Subalocar por anúncio</span></summary>
        <form className="budget-manager-form" onSubmit={allocateAd}>
          {field('Campanha', <select required value={activeCampaignAllocationId} onChange={(event) => setCampaignAllocationId(event.target.value)}><option value="">Selecione</option>{availableCampaignAllocations.map((allocation) => <option key={allocation.id} value={allocation.id}>{allocation.campaign_id}</option>)}</select>)}
          {field('Listing / Ad ID', <input required value={adForm.listing_id} onChange={(event) => setAdForm({ ...adForm, listing_id: event.target.value })} />)}
          {field('Ad Group ID (opcional)', <input value={adForm.ad_group_id} onChange={(event) => setAdForm({ ...adForm, ad_group_id: event.target.value })} />)}
          {field('Valor', <input required inputMode="decimal" placeholder="0,00" value={adForm.amount} onChange={(event) => setAdForm({ ...adForm, amount: event.target.value })} />)}
          <button className="primary-button" disabled={mutation.isPending || !activeCampaignAllocationId}><Plus size={14} /> Subalocar</button>
        </form>
        <div className="budget-manager-list">{(adAllocations.data ?? []).map((allocation) => <div key={allocation.id}><span>{allocation.listing_id}{allocation.ad_group_id ? ` · grupo ${allocation.ad_group_id}` : ''}</span><strong>{formatMoney(allocation.allocated_amount, allocation.currency)}</strong></div>)}</div>
      </details>

      <details className="budget-manager-panel panel"><summary><span><ArrowLeftRight size={15} /> Gasto, transferência e liberação</span></summary>
        <div className="budget-manager-three-forms">
          <form className="budget-manager-form" onSubmit={recordSpend}><h4>Gasto efetivo</h4>
            {field('Detalhe do anúncio (opcional)', <select name="ad_allocation_id" defaultValue=""><option value="">Gasto de campanha sem rateio</option>{(adAllocations.data ?? []).map((allocation) => <option key={allocation.id} value={allocation.id}>{allocation.listing_id}</option>)}</select>)}
            {field('Valor', <input required inputMode="decimal" value={spendForm.amount} onChange={(event) => setSpendForm({ ...spendForm, amount: event.target.value })} />)}
            {field('Data', <input required type="date" value={spendForm.spend_date} onChange={(event) => setSpendForm({ ...spendForm, spend_date: event.target.value })} />)}
            {field('Observação', <input value={spendForm.notes} onChange={(event) => setSpendForm({ ...spendForm, notes: event.target.value })} />)}
            <button className="primary-button" disabled={mutation.isPending || !activeCampaignAllocationId}>Registrar gasto</button>
          </form>
          <form className="budget-manager-form" onSubmit={transfer}><h4>Transferir verba</h4>
            {field('Campanha de destino', <select required value={transferForm.target_campaign_id} onChange={(event) => setTransferForm({ ...transferForm, target_campaign_id: event.target.value })}><option value="">Selecione</option>{availableCampaignAllocations.filter((item) => item.id !== activeCampaignAllocationId).map((item) => <option key={item.id} value={item.campaign_id}>{item.campaign_id}</option>)}</select>)}
            {field('Valor', <input required inputMode="decimal" value={transferForm.amount} onChange={(event) => setTransferForm({ ...transferForm, amount: event.target.value })} />)}
            {field('Motivo', <input required value={transferForm.reason} onChange={(event) => setTransferForm({ ...transferForm, reason: event.target.value })} />)}
            <button className="secondary-button" disabled={mutation.isPending || !activeCampaignAllocationId || !transferForm.target_campaign_id}>Transferir</button>
          </form>
          <form className="budget-manager-form" onSubmit={release}><h4>Liberar verba não consumida</h4>
            {field('Valor', <input required inputMode="decimal" value={releaseForm.amount} onChange={(event) => setReleaseForm({ ...releaseForm, amount: event.target.value })} />)}
            {field('Motivo', <input required value={releaseForm.reason} onChange={(event) => setReleaseForm({ ...releaseForm, reason: event.target.value })} />)}
            <button className="secondary-button" disabled={mutation.isPending || !activeCampaignAllocationId}>Liberar</button>
          </form>
        </div>
      </details>
    </section>

    <section className="budget-manager-columns">
      <article className="budget-manager-panel panel"><div className="budget-manager-heading"><div><h3>Posição por campanha</h3><p>Gasto é separado da verba alocada; resíduo de campanha não é rateado.</p></div></div>
        <div className="budget-manager-table"><div className="budget-manager-row header"><span>Campanha</span><span>Alocado</span><span>Subalocado</span><span>Gasto efetivo</span><span>Saldo</span><span>Pacing</span></div>
          {(current?.campaigns ?? []).map((campaign) => <div className="budget-manager-row" key={campaign.campaign_id}><span><strong>{campaign.campaign_name}</strong>{campaign.over_allocation && <em>Acima do limite</em>}</span><span>{formatMoney(campaign.allocated_amount, campaign.currency)}</span><span>{formatMoney(campaign.suballocated_amount, campaign.currency)}<small>Não alocado: {formatMoney(campaign.unsuballocated_amount, campaign.currency)}</small></span><span>{formatMoney(campaign.effective_spend, campaign.currency)}</span><span>{formatMoney(campaign.remaining_balance, campaign.currency)}</span><span>{campaign.pacing?.pacing_percent == null ? campaign.pacing?.status ?? 'Indisponível' : formatPercent(campaign.pacing.pacing_percent)}{campaign.pacing?.projected_spend != null && <small>Projeção: {formatMoney(campaign.pacing.projected_spend, campaign.currency)}</small>}</span></div>)}
          {(current?.campaigns ?? []).length === 0 && <p className="budget-manager-empty">Nenhuma campanha alocada no plano vigente.</p>}
        </div>
      </article>
      <article className="budget-manager-panel panel"><div className="budget-manager-heading"><div><h3>Gastos registrados</h3><p>Valores efetivos com usuário e data.</p></div></div><div className="budget-manager-list">
        {(spend.data ?? []).map((item) => <div key={item.id}><span>{formatDate(item.spend_date)} · {item.listing_id ?? 'campanha sem anúncio'} · {item.recorded_by}</span><strong>{formatMoney(item.amount, item.currency)}</strong></div>)}
        {(spend.data ?? []).length === 0 && <p className="budget-manager-empty">Sem gastos registrados para a campanha selecionada.</p>}
      </div></article>
      <article className="budget-manager-panel panel"><div className="budget-manager-heading"><div><h3>Ledger do envelope</h3><p>Movimentos append-only, com autor, motivo e idempotência.</p></div></div><div className="budget-manager-list">
        {(ledger.data ?? []).map((entry) => <div key={entry.id}><span>{entry.entry_type} · {entry.campaign_id ?? 'envelope'} · {entry.created_by}<small>{entry.notes} · chave {entry.idempotency_key}</small></span><strong>{formatMoney(entry.amount, entry.currency)}</strong></div>)}
        {(ledger.data ?? []).length === 0 && <p className="budget-manager-empty">O ledger deste envelope está vazio.</p>}
      </div></article>
    </section>
    <section className="budget-manager-footnote"><AlertCircle size={15} /><p>Gasto declarado nas análises existentes não é conciliado automaticamente com gasto efetivo registrado no ledger. Valores de Ads da fonte e movimentos internos são comparados, nunca somados.</p></section>
  </div>
}
