import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Chart } from '../../design-system/Chart'
import { Save } from 'lucide-react'
import { Callout, EmptyState, SegmentedControl, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { compareDecimals, formatDate, formatDecimal, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { parseMoneyInput } from './budgetStatus'

import { C, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
type NullableString = string | null
type PlanMode = 'retorno' | 'escala'
type PlanSaveStatus = 'rascunho' | 'aprovado' | 'arquivado'
type ActionStatus = 'planejada' | 'aplicada'

type CampaignExpected = {
  clicks: NullableString
  orders: NullableString
  revenue: NullableString
  roas: NullableString
  cpc: NullableString
  cvr_pct: NullableString
  cvr_interval_pct: [string, string] | null
  aov: NullableString
  clicks_per_sale: NullableString
  clicks_per_sale_interval: [string, string] | null
  budget_per_order: NullableString
}
type CampaignLine = {
  campaign: string
  status: string | null
  daily_budget: NullableString
  spend: NullableString
  revenue: NullableString
  roas: NullableString
  roas_history: NullableString
  weeks: number
  roas_interval: [string, string] | null
  proof: string
  proof_label: string
  acos_pct: NullableString
  capacity: {
    spend: NullableString
    factor: NullableString
    reason: string
    share_lost_budget_pct: NullableString
    share_lost_rank_pct: NullableString
    share_won_pct: NullableString
  }
  planned: {
    month: NullableString
    future: NullableString
    daily: NullableString
    cut: NullableString
    baseline_future: NullableString
    delta_future: NullableString
  }
  expected: CampaignExpected
  roas_target_suggested: NullableString
  required_roas: NullableString
  why: string
}
type BrandPlan = {
  month: string
  brand: string
  mode: PlanMode
  mode_label: string
  status: string
  budget: { amount: NullableString; source: string }
  acos: { base_pct: NullableString; source: string; floor_roas: NullableString; target_acos_pct: NullableString; max_acos_pct: NullableString }
  goal: {
    revenue: NullableString
    required_roas: NullableString
    expected_revenue: NullableString
    gap: NullableString
    required_orders: NullableString
    required_clicks: NullableString
    required_budget: NullableString
    status: string
  } | null
  required_roas: NullableString
  days: { in_month: number; done: number; remaining: number; data_to: string | null; coverage_complete: boolean }
  totals: {
    spend_own: NullableString
    spend_shared: NullableString
    spend_total: NullableString
    shared_reserve: NullableString
    shared_projected_spend: NullableString
    shared_projected_revenue: NullableString
    allocatable: NullableString
    planned_own: NullableString
    planned_future: NullableString
    planned_total: NullableString
    leftover: NullableString
    over_budget: NullableString
    expected_own_revenue: NullableString
    expected_brand_revenue: NullableString
    expected_roas: NullableString
    revenue_so_far: NullableString
    clicks_per_sale: NullableString
    budget_per_sale: NullableString
    aggregate_cpc: NullableString
  }
  shared: Array<{ campaign: string; spend: NullableString; revenue: NullableString; roas: NullableString }>
  campaigns: CampaignLine[]
  levers: Array<{ kind: string; campaign: string; text: string }>
  warnings: string[]
  limits: string[]
  unmapped_shared: { spend: NullableString; by_campaign: Array<{ campaign: string; spend: NullableString }> }
  saved: SavedPlan[]
}
type SavedPlan = {
  plan_id: string
  version: number
  month: string
  brand: string
  mode: string
  status: string
  status_label: string
  note: string | null
  author: string
  created_at: string
  budget_amount: NullableString
  totals: BrandPlan['totals']
  days: BrandPlan['days']
}
type PlanDetail = {
  plan: SavedPlan & { payload: BrandPlan }
  comparison: {
    month: string
    brand: string
    days: { in_month: number; done: number; data_to: string | null }
    totals: {
      planned_own: NullableString
      planned_pace: NullableString
      actual_own_spend: NullableString
      actual_own_revenue: NullableString
      actual_own_roas: NullableString
      actual_shared_spend: NullableString
      actual_shared_revenue: NullableString
      actual_brand_spend: NullableString
      actual_brand_revenue: NullableString
      expected_own_revenue: NullableString
      spend_vs_pace: NullableString
    }
    lines: Array<{
      campaign: string
      planned_month: NullableString
      planned_pace: NullableString
      actual_spend: NullableString
      actual_revenue: NullableString
      actual_roas: NullableString
      actual_clicks: NullableString
      actual_orders: NullableString
      expected_revenue: NullableString
      expected_roas: NullableString
      spend_vs_pace: NullableString
      status: string
    }>
    note: string
  }
}
type AdsAction = {
  action_id: string
  month: string
  brand: string
  campaign: string | null
  kind: string
  kind_label: string
  amount: NullableString
  note: string | null
  effective_date: string | null
  status: ActionStatus
  author: string
  created_at: string
  version: number
}
type AppliedSimulation = {
  target_acos: string | null
  max_acos: string | null
  goal_revenue: string | null
  budget: string | null
}

const EMPTY_SIMULATION: AppliedSimulation = { target_acos: null, max_acos: null, goal_revenue: null, budget: null }
const SAVE_STATUSES: Array<{ value: PlanSaveStatus; label: string }> = [
  { value: 'rascunho', label: 'Rascunho' },
  { value: 'aprovado', label: 'Aprovado' },
  { value: 'arquivado', label: 'Arquivado' },
]
const ACTION_KINDS = [
  { value: 'orcamento', label: 'Orçamento diário' },
  { value: 'roas', label: 'ROAS objetivo' },
  { value: 'pausar', label: 'Pausar campanha' },
  { value: 'reativar', label: 'Reativar campanha' },
  { value: 'anuncio', label: 'Novo anúncio' },
  { value: 'outro', label: 'Outro' },
] as const
type ActionKind = (typeof ACTION_KINDS)[number]['value']

const PLAN_STATUS_LABEL: Record<string, string> = {
  ok: 'Plano dentro da verba',
  sobra: 'Sobra sem destino provado',
  corte: 'Corte para caber na verba',
  sem_verba: 'Sem verba definida',
  sem_acos: 'Sem ACOS para o piso',
}
const GOAL_STATUS_LABEL: Record<string, string> = {
  alcancavel: 'Meta alcançável com o plano',
  conflita_com_piso: 'Meta pede ROAS abaixo do piso',
  nao_alcancavel: 'Meta não alcançável com esta verba',
}
const PROOF_TONE: Record<string, Tone> = {
  prova_acima: 'positive',
  prova_abaixo: 'negative',
  incerta: 'warning',
  amostra_insuficiente: 'neutral',
  sem_gasto: 'neutral',
  sem_piso: 'warning',
}

const money = (value: NullableString) => formatMoney(value, 'BRL', '—')
const decimalText = (value: NullableString, precision: number) => formatDecimal(value, precision) ?? '—'
const multiple = (value: NullableString) => formatMultiple(value)
const percent = (value: NullableString) => formatPercent(value, { unavailable: '—' })

function intervalText(value: [string, string] | null, format: (item: string) => string): string {
  return value ? `${format(value[0])} a ${format(value[1])}` : 'sem faixa'
}

function SpendChart({ campaigns }: { campaigns: CampaignLine[] }) {
  if (!campaigns.length) return null
  const pal = dvpPalette()
  const height = Math.max(190, campaigns.length * 58 + 64)
  return (
    <div className="bp-chart">
      <Chart label="Gráfico de gasto realizado e planejado no mês por campanha"
        style={{ height }}
        option={{
          legend: { data: ['Gasto até a data', 'Planejado no mês'], textStyle: { color: C.n600, fontSize: 12 }, top: 0, left: 0 },
          grid: { left: 118, right: 18, top: 34, bottom: 26 },
          tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            formatter: (params: Array<{ dataIndex: number }>) => {
              const line = campaigns[params[0].dataIndex]
              if (!line) return ''
              return formatRichTooltip({
                title: line.campaign,
                subtitle: 'Realizado × planejado no mês',
                rows: [
                  { label: 'Gasto até a data', value: money(line.spend), dotColor: pal.revenue, tone: 'info' },
                  { label: 'Planejado no mês', value: money(line.planned.month), dotColor: C.blueSoft },
                ],
              })
            },
          },
          xAxis: {
            type: 'value',
            axisLabel: {
              color: C.n500,
              fontSize: 12,
              formatter: (value: number) => `R$ ${new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 0 }).format(value)}`,
            },
            splitLine: { lineStyle: { color: C.n100 } },
          },
          yAxis: {
            type: 'category',
            inverse: true,
            data: campaigns.map((line) => line.campaign),
            axisLabel: { color: C.n600, fontSize: 12 },
            axisLine: { lineStyle: { color: C.n300 } },
          },
          series: [
            {
              name: 'Gasto até a data',
              type: 'bar',
              barMaxWidth: 14,
              // Valores só para desenhar; os números exibidos vêm do texto decimal da API.
              data: campaigns.map((line) => ({ value: line.spend == null ? null : Number(line.spend), itemStyle: { color: pal.revenue, borderRadius: [0, 4, 4, 0] } })),
            },
            {
              name: 'Planejado no mês',
              type: 'bar',
              barMaxWidth: 14,
              data: campaigns.map((line) => ({ value: line.planned.month == null ? null : Number(line.planned.month), itemStyle: { color: C.blueSoft, borderRadius: [0, 4, 4, 0] } })),
            },
          ],
        }}
      />
    </div>
  )
}

/**
 * Plano de verba por marca: simula a distribuição da verba do mês e guarda versões.
 * Nada aqui altera o Mercado Livre: salvar o plano é registro local e o diário é manual.
 */
export function BrandPlanPanel({ month, brands, onEditRules }: { month: string; brands: string[]; onEditRules?: () => void }) {
  const queryClient = useQueryClient()
  const [brandChoice, setBrandChoice] = useState('')
  const brand = brands.includes(brandChoice) ? brandChoice : brands[0] ?? ''
  const [seenContext, setSeenContext] = useState(`${month}|${brand}`)
  const [mode, setMode] = useState<PlanMode>('retorno')
  const [draftTargetAcos, setDraftTargetAcos] = useState('')
  const [draftMaxAcos, setDraftMaxAcos] = useState('')
  const [draftGoal, setDraftGoal] = useState('')
  const [draftBudget, setDraftBudget] = useState('')
  const [applied, setApplied] = useState<AppliedSimulation>(EMPTY_SIMULATION)
  const [error, setError] = useState('')
  const [message, setMessage] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)
  const [saveStatus, setSaveStatus] = useState<PlanSaveStatus>('rascunho')
  const [saveNote, setSaveNote] = useState('')
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null)

  const [editingActionId, setEditingActionId] = useState<string | null>(null)
  const [actionCampaign, setActionCampaign] = useState('')
  const [actionKind, setActionKind] = useState<ActionKind>('orcamento')
  const [actionAmount, setActionAmount] = useState('')
  const [actionDate, setActionDate] = useState('')
  const [actionStatus, setActionStatus] = useState<ActionStatus>('aplicada')
  const [actionNote, setActionNote] = useState('')

  const resetActionForm = () => {
    setEditingActionId(null)
    setActionCampaign('')
    setActionKind('orcamento')
    setActionAmount('')
    setActionDate('')
    setActionStatus('aplicada')
    setActionNote('')
  }

  // Ao trocar de marca/mês a simulação e a seleção pertencem ao contexto anterior: ajustar na
  // própria renderização (sem efeito) quando o contexto muda.
  const contextKey = `${month}|${brand}`
  if (contextKey !== seenContext) {
    setSeenContext(contextKey)
    setApplied(EMPTY_SIMULATION)
    setDraftTargetAcos('')
    setDraftMaxAcos('')
    setDraftGoal('')
    setDraftBudget('')
    setError('')
    setMessage(null)
    setSaveStatus('rascunho')
    setSaveNote('')
    setSelectedPlanId(null)
    resetActionForm()
  }

  const params = new URLSearchParams({ month, brand, mode })
  if (mode === 'retorno' && applied.target_acos) params.set('target_acos', applied.target_acos)
  if (mode === 'escala' && applied.max_acos) params.set('max_acos', applied.max_acos)
  if (applied.goal_revenue) params.set('goal_revenue', applied.goal_revenue)
  if (applied.budget) params.set('budget', applied.budget)

  const planQuery = useQuery({
    queryKey: ['brand-plan', month, brand, mode, applied.target_acos, applied.max_acos, applied.goal_revenue, applied.budget],
    queryFn: () => api<BrandPlan>(`/api/v1/management/brand-plan?${params.toString()}`),
    enabled: Boolean(month && brand),
  })
  const data = planQuery.data

  const detailQuery = useQuery({
    queryKey: ['brand-plan-saved', selectedPlanId],
    queryFn: () => api<PlanDetail>(`/api/v1/management/brand-plan/${encodeURIComponent(selectedPlanId ?? '')}`),
    enabled: Boolean(selectedPlanId),
  })

  const actionsQuery = useQuery({
    queryKey: ['brand-actions', month, brand],
    queryFn: () => {
      const actionParams = new URLSearchParams({ month, brand })
      return api<{ actions: AdsAction[] }>(`/api/v1/management/brand-actions?${actionParams.toString()}`)
    },
    enabled: Boolean(month && brand),
  })

  const invalidatePlans = async () => {
    await queryClient.invalidateQueries({ queryKey: ['brand-plan'] }, { cancelRefetch: false })
    await queryClient.invalidateQueries({ queryKey: ['brand-plan-saved'] }, { cancelRefetch: false })
  }

  const savePlan = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ saved: { plan_id: string; version: number }; plan: BrandPlan }>(
      '/api/v1/management/brand-plan',
      { method: 'POST', body: JSON.stringify(body) },
    ),
    onSuccess: async (result) => {
      setSelectedPlanId(result.saved.plan_id)
      setMessage({ tone: 'positive', text: `Plano v${result.saved.version} salvo. As versões anteriores ficam no histórico; nada foi alterado no Mercado Livre.` })
      await invalidatePlans()
    },
    onError: (err: Error) => setMessage({ tone: 'negative', text: err.message }),
  })

  const deletePlan = useMutation({
    mutationFn: (planId: string) => api(`/api/v1/management/brand-plan/${encodeURIComponent(planId)}`, { method: 'DELETE' }),
    onSuccess: async (_result, planId) => {
      if (selectedPlanId === planId) setSelectedPlanId(null)
      setMessage({ tone: 'positive', text: 'Plano excluído da lista. O histórico continua guardado como versão excluída.' })
      await invalidatePlans()
    },
    onError: (err: Error) => setMessage({ tone: 'negative', text: err.message }),
  })

  const saveAction = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ saved: { action_id: string; version: number } }>(
      '/api/v1/management/brand-actions',
      { method: 'POST', body: JSON.stringify(body) },
    ),
    onSuccess: async (result) => {
      setMessage({ tone: 'positive', text: `Ação registrada (v${result.saved.version}). É um diário manual: nada foi enviado ao Mercado Livre.` })
      resetActionForm()
      await queryClient.invalidateQueries({ queryKey: ['brand-actions'] }, { cancelRefetch: false })
    },
    onError: (err: Error) => setMessage({ tone: 'negative', text: err.message }),
  })

  const deleteAction = useMutation({
    mutationFn: (actionId: string) => api(`/api/v1/management/brand-actions/${encodeURIComponent(actionId)}`, { method: 'DELETE' }),
    onSuccess: async (_result, actionId) => {
      if (editingActionId === actionId) resetActionForm()
      setMessage({ tone: 'positive', text: 'Ação excluída da lista. O histórico continua guardado como versão excluída.' })
      await queryClient.invalidateQueries({ queryKey: ['brand-actions'] }, { cancelRefetch: false })
    },
    onError: (err: Error) => setMessage({ tone: 'negative', text: err.message }),
  })

  const applySimulation = () => {
    setError('')
    setMessage(null)
    const acosText = mode === 'retorno' ? draftTargetAcos : draftMaxAcos
    const acos = acosText.trim() ? parseMoneyInput(acosText) : null
    const goal = draftGoal.trim() ? parseMoneyInput(draftGoal) : null
    const budget = draftBudget.trim() ? parseMoneyInput(draftBudget) : null
    if (acos === 'invalid' || goal === 'invalid' || budget === 'invalid') {
      setError('Use valores como 25 (ACOS em %) e 1.000,00 (meta e verba simulada em R$).')
      return
    }
    if (acos && (compareDecimals(acos, '0') <= 0 || compareDecimals(acos, '100') > 0)) {
      setError('O ACOS precisa ficar entre 0,01 e 100.')
      return
    }
    if (goal && compareDecimals(goal, '0') <= 0) {
      setError('A meta de faturamento precisa ser maior que zero.')
      return
    }
    if (budget && compareDecimals(budget, '0') <= 0) {
      setError('A verba simulada precisa ser maior que zero.')
      return
    }
    setApplied({
      target_acos: mode === 'retorno' ? acos : null,
      max_acos: mode === 'escala' ? acos : null,
      goal_revenue: goal,
      budget,
    })
  }

  const clearSimulation = () => {
    setDraftTargetAcos('')
    setDraftMaxAcos('')
    setDraftGoal('')
    setDraftBudget('')
    setApplied(EMPTY_SIMULATION)
    setError('')
  }

  const submitPlan = () => {
    setMessage(null)
    const body: Record<string, unknown> = {
      month,
      brand,
      mode,
      status: saveStatus,
      note: saveNote.trim() || null,
    }
    if (selectedPlanId) body.plan_id = selectedPlanId
    if (mode === 'retorno' && applied.target_acos) body.target_acos_pct = applied.target_acos
    if (mode === 'escala' && applied.max_acos) body.max_acos_pct = applied.max_acos
    if (applied.goal_revenue) body.goal_revenue = applied.goal_revenue
    if (applied.budget) body.budget_amount = applied.budget
    savePlan.mutate(body)
  }

  const submitAction = () => {
    setMessage(null)
    const amount = actionAmount.trim() ? parseMoneyInput(actionAmount) : null
    if (amount === 'invalid') {
      setMessage({ tone: 'negative', text: 'Valor da ação inválido. Use, por exemplo, 180,00.' })
      return
    }
    const body: Record<string, unknown> = {
      month,
      brand,
      campaign: actionCampaign.trim() || null,
      kind: actionKind,
      amount,
      note: actionNote.trim() || null,
      effective_date: actionDate || null,
      status: actionStatus,
    }
    if (editingActionId) body.action_id = editingActionId
    saveAction.mutate(body)
  }

  const editAction = (action: AdsAction) => {
    setEditingActionId(action.action_id)
    setActionCampaign(action.campaign ?? '')
    setActionKind(ACTION_KINDS.some((kind) => kind.value === action.kind) ? (action.kind as ActionKind) : 'outro')
    setActionAmount(action.amount ? action.amount.replace('.', ',') : '')
    setActionDate(action.effective_date ?? '')
    setActionStatus(action.status)
    setActionNote(action.note ?? '')
    setMessage(null)
  }

  if (!month || !brands.length) {
    return (
      <section className="mv-card">
        <EmptyState
          title="Escolha uma marca"
          description="O plano usa a verba da marca definida em Regras. Aguarde as regras carregarem ou informe uma marca na aba Regras."
          action={onEditRules ? <button type="button" className="secondary-button" onClick={onEditRules}>Ir para Regras</button> : undefined}
        />
      </section>
    )
  }

  const campaignOptions = Array.from(new Set([
    ...(data?.campaigns.map((line) => line.campaign) ?? []),
    ...(data?.shared.map((line) => line.campaign) ?? []),
  ]))
  const comparison = detailQuery.data?.comparison
  const unmappedPositive = Boolean(data?.unmapped_shared.spend && compareDecimals(data.unmapped_shared.spend, '0') > 0)

  return (
    <section className="bp-plan" aria-label="Plano de verba por marca">
      <div className="mv-card bp-controls-card">
        <div className="bp-controls">
          <label className="bp-field">
            Marca do plano
            <select aria-label="Marca do plano" value={brand} onChange={(event) => setBrandChoice(event.target.value)}>
              {brands.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <div>
            <span className="bp-field-label">Modo</span>
            <SegmentedControl<PlanMode>
              value={mode}
              onChange={setMode}
              ariaLabel="Modo do plano"
              options={[{ value: 'retorno', label: 'Retorno' }, { value: 'escala', label: 'Escala' }]}
            />
          </div>
        </div>
        <p className="mv-muted">
          <b>Retorno</b> só distribui onde o histórico prova ROAS acima do piso do <b>ACOS alvo</b>.{' '}
          <b>Escala</b> usa o <b>ACOS máximo</b> (aceita um pouco mais de ACOS para crescer). Se não houver destino provado, a sobra fica visível.
        </p>
        <form className="bp-simulation" onSubmit={(event) => { event.preventDefault(); applySimulation() }}>
          {mode === 'retorno' ? (
            <label className="bp-field">
              ACOS alvo (%)
              <input className="ab-input bp-num" inputMode="decimal" placeholder="ex.: 25" aria-label="ACOS alvo em percentual"
                value={draftTargetAcos} onChange={(event) => setDraftTargetAcos(event.target.value)} />
            </label>
          ) : (
            <label className="bp-field">
              ACOS máximo (%)
              <input className="ab-input bp-num" inputMode="decimal" placeholder="ex.: 35" aria-label="ACOS máximo em percentual"
                value={draftMaxAcos} onChange={(event) => setDraftMaxAcos(event.target.value)} />
            </label>
          )}
          <label className="bp-field">
            Meta de faturamento
            <input className="ab-input bp-num" inputMode="decimal" placeholder="opcional" aria-label="Meta de faturamento no mês"
              value={draftGoal} onChange={(event) => setDraftGoal(event.target.value)} />
          </label>
          <label className="bp-field">
            Verba simulada
            <input className="ab-input bp-num" inputMode="decimal" placeholder="opcional" aria-label="Verba simulada no mês"
              value={draftBudget} onChange={(event) => setDraftBudget(event.target.value)} />
          </label>
          <div className="bp-simulation__actions">
            <button type="submit" className="primary-button">Simular plano</button>
            <button type="button" className="secondary-button" onClick={clearSimulation}
              disabled={!applied.target_acos && !applied.max_acos && !applied.goal_revenue && !applied.budget
                && !draftTargetAcos && !draftMaxAcos && !draftGoal && !draftBudget}>
              Limpar simulação
            </button>
          </div>
        </form>
        {applied.budget && (
          <p className="bp-sim-note" role="status">
            Verba simulada de <b>{money(applied.budget)}</b>: o plano salvo guarda esta verba. O limite da marca em Verba e regras não muda.
          </p>
        )}
      </div>

      {error && <Callout tone="negative" title="Confira os valores">{error}</Callout>}
      {message && <Callout tone={message.tone} title={message.tone === 'positive' ? 'Pronto' : 'Não deu certo'}>{message.text}</Callout>}
      {planQuery.isError && (
        <Callout tone="negative" title="Não foi possível montar o plano">
          {(planQuery.error as Error | null)?.message ?? 'Erro.'}{' '}
          <button type="button" className="link-button" onClick={() => void planQuery.refetch()}>Tentar de novo</button>
        </Callout>
      )}
      {planQuery.isLoading && !data && <Skeleton lines={8} />}

      {data && (
        <>
          {data.warnings.map((warning) => <Callout key={warning} tone="info" title="Leia antes">{warning}</Callout>)}
          {data.budget.amount == null && onEditRules && (
            <Callout tone="warning" title="Verba ainda não definida">
              Defina o limite mensal da marca em Regras para o plano distribuir a verba do mês.{' '}
              <button type="button" className="link-button" onClick={onEditRules}>Definir a verba em Regras</button>
            </Callout>
          )}
          {unmappedPositive && (
            <Callout tone="warning" title="Gasto compartilhado sem marca">
              {money(data.unmapped_shared.spend)} em campanhas compartilhadas não tem marca resolvida e fica fora de qualquer verba:{' '}
              {data.unmapped_shared.by_campaign.map((item) => `${item.campaign}: ${money(item.spend)}`).join(' · ')}.
              Informe em “Marca dos anúncios” na aba Regras.
            </Callout>
          )}

          <section className="mv-tiles" aria-label="Resumo do plano">
            <article className="mv-tile">
              <span className="mv-tile__label">Verba do mês</span>
              <strong className="mv-tile__value">{money(data.budget.amount)}</strong>
              <span className="mv-tile__foot">{data.budget.source} · piso {multiple(data.acos.floor_roas)}</span>
            </article>
            <article className="mv-tile">
              <span className="mv-tile__label">Gasto até {data.days.data_to ? formatDate(data.days.data_to).slice(0, 5) : 'a data'}</span>
              <strong className="mv-tile__value">{money(data.totals.spend_total)}</strong>
              <span className="mv-tile__foot">{data.days.done} de {data.days.in_month} dias{data.days.coverage_complete ? ' · mês fechado' : ' · estimativa'}</span>
            </article>
            <article className="mv-tile">
              <span className="mv-tile__label">Disponível nas campanhas próprias</span>
              <strong className="mv-tile__value">{money(data.totals.allocatable)}</strong>
              <span className="mv-tile__foot">já desconta a reserva das compartilhadas</span>
            </article>
            <article className="mv-tile">
              <span className="mv-tile__label">Planejado no mês</span>
              <strong className="mv-tile__value">{money(data.totals.planned_total)}</strong>
              <span className="mv-tile__foot">{PLAN_STATUS_LABEL[data.status] ?? data.status}</span>
            </article>
            <article className="mv-tile">
              <span className="mv-tile__label">Sobra sem destino</span>
              <strong className="mv-tile__value">{data.totals.over_budget ? money(data.totals.over_budget) : money(data.totals.leftover)}</strong>
              <span className="mv-tile__foot">{data.totals.over_budget ? 'gasto já passou da verba' : 'não vira gasto sem prova de ROAS'}</span>
            </article>
            <article className="mv-tile">
              <span className="mv-tile__label">Receita esperada</span>
              <strong className="mv-tile__value">{money(data.totals.expected_brand_revenue)}</strong>
              <span className="mv-tile__foot">ROAS esperado {multiple(data.totals.expected_roas)}</span>
            </article>
          </section>

          {data.goal && (
            <Callout
              tone={data.goal.status === 'alcancavel' ? 'positive' : data.goal.status === 'conflita_com_piso' ? 'warning' : 'info'}
              title={`Meta de faturamento — ${GOAL_STATUS_LABEL[data.goal.status] ?? data.goal.status}`}
            >
              Meta {money(data.goal.revenue)}; receita esperada {money(data.goal.expected_revenue)}; lacuna {money(data.goal.gap)}.
              {' '}ROAS real necessário sobre a verba: <b>{multiple(data.goal.required_roas)}</b>
              {data.goal.required_orders && <> · {decimalText(data.goal.required_orders, 0)} pedidos</>}
              {data.goal.required_clicks && <> · {decimalText(data.goal.required_clicks, 0)} cliques</>}
              {data.goal.required_budget && <> · verba estimada {money(data.goal.required_budget)}</>}.
              {' '}O ROAS necessário sem meta é o piso de {multiple(data.acos.floor_roas)}.
            </Callout>
          )}

          <section className="mv-card">
            <h3 className="bp-heading">Onde aplicar</h3>
            <p className="mv-muted">
              Gasto até {data.days.data_to ? formatDate(data.days.data_to) : 'a data dos relatórios'} × planejado para o mês inteiro.
              A tabela abaixo é a fonte dos números; o gráfico só desenha.
            </p>
            <SpendChart campaigns={data.campaigns} />
            {data.campaigns.length === 0 ? (
              <EmptyState title="Sem campanha própria neste mês" description="A marca não tem campanha própria no período. A verba só pode ir para campanhas compartilhadas, que não são rateadas por título." />
            ) : (
              <div className="table-wrap">
                <table className="mv-table ab-table bp-table">
                  <thead>
                    <tr>
                      <th>Campanha</th>
                      <th className="num">Gasto no mês</th>
                      <th className="num">ROAS</th>
                      <th className="num">Planejado no mês</th>
                      <th className="num">Receita esperada</th>
                      <th className="num">Cliques por venda</th>
                      <th className="num">ROAS objetivo</th>
                      <th>Por quê</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.campaigns.map((line) => (
                      <tr key={line.campaign}>
                        <td>
                          <strong>{line.campaign}</strong>
                          {line.status && <small>{line.status}</small>}
                          {line.daily_budget && <small>orçamento diário {money(line.daily_budget)}</small>}
                        </td>
                        <td className="num">
                          {money(line.spend)}
                          <small>receita {money(line.revenue)}</small>
                          <small>ACOS {percent(line.acos_pct)}</small>
                        </td>
                        <td className="num">
                          {multiple(line.roas)}
                          <small>histórico {multiple(line.roas_history)} · {line.weeks} sem.</small>
                          <small>faixa {intervalText(line.roas_interval, multiple)}</small>
                        </td>
                        <td className="num">
                          {money(line.planned.month)}
                          <small>futuro {money(line.planned.future)} · {money(line.planned.daily)}/dia</small>
                          {line.planned.cut && compareDecimals(line.planned.cut, '0') > 0 && <small className="mv-neg">corta {money(line.planned.cut)}</small>}
                          {line.planned.delta_future && compareDecimals(line.planned.delta_future, '0') > 0 && <small className="mv-pos">+{money(line.planned.delta_future)} na reta final</small>}
                          <small title={line.capacity.reason}>capacidade {money(line.capacity.spend)}{line.capacity.factor ? ` (${decimalText(line.capacity.factor, 2)}×)` : ''}</small>
                        </td>
                        <td className="num">
                          {money(line.expected.revenue)}
                          <small>ROAS esp. {multiple(line.expected.roas)}</small>
                          <small>{decimalText(line.expected.orders, 0)} pedidos · {decimalText(line.expected.clicks, 0)} cliques no futuro</small>
                        </td>
                        <td className="num">
                          {decimalText(line.expected.clicks_per_sale, 1)}
                          <small>faixa {intervalText(line.expected.clicks_per_sale_interval, (item) => decimalText(item, 1))}</small>
                          <small>{money(line.expected.budget_per_order)} por venda</small>
                        </td>
                        <td className="num">
                          {multiple(line.roas_target_suggested)}
                          <small>necessário real {multiple(line.required_roas)}</small>
                          <small>CPC {money(line.expected.cpc)} · CVR {percent(line.expected.cvr_pct)}</small>
                        </td>
                        <td className="bp-why">
                          <StatusPill tone={PROOF_TONE[line.proof] ?? 'neutral'}>{line.proof_label}</StatusPill>
                          <p>{line.why}</p>
                          {line.capacity.reason && <small>{line.capacity.reason}</small>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {data.levers.length > 0 && (
              <div className="bp-levers">
                <strong>Alavancas para a sobra</strong>
                <ul>
                  {data.levers.map((lever) => (
                    <li key={`${lever.kind}-${lever.campaign}-${lever.text}`}>
                      {lever.campaign ? <b>{lever.campaign}: </b> : null}{lever.text}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {data.shared.length > 0 && (
            <section className="mv-card">
              <h3 className="bp-heading">Campanhas compartilhadas</h3>
              <p className="mv-muted">
                O gasto da marca nelas vem do anúncio, não do título da campanha. A reserva de {money(data.totals.shared_reserve)} cobre só os dias que faltam,
                para não contar duas vezes o que já foi gasto.
              </p>
              <div className="table-wrap">
                <table className="mv-table ab-table">
                  <thead><tr><th>Campanha</th><th className="num">Gasto da marca</th><th className="num">Receita de Ads</th><th className="num">ROAS</th></tr></thead>
                  <tbody>
                    {data.shared.map((line) => (
                      <tr key={line.campaign}>
                        <td>{line.campaign}</td>
                        <td className="num">{money(line.spend)}</td>
                        <td className="num">{money(line.revenue)}</td>
                        <td className="num">{multiple(line.roas)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="mv-card">
            <h3 className="bp-heading">Salvar este plano</h3>
            <p className="mv-muted">
              Salvar grava uma versão do cálculo atual, com o total naquele momento. Reimportar relatórios não muda o plano salvo;
              a comparação abaixo confronta o snapshot com o realizado do mês.
              {selectedPlanId ? ' Como há um plano selecionado, salvar cria a próxima versão dele.' : ''}
            </p>
            <div className="bp-save">
              <label className="bp-field">
                Situação do plano
                <select aria-label="Situação do plano" value={saveStatus} onChange={(event) => setSaveStatus(event.target.value as PlanSaveStatus)}>
                  {SAVE_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <label className="bp-field bp-field--grow">
                Observação do plano
                <input aria-label="Observação do plano" value={saveNote} onChange={(event) => setSaveNote(event.target.value)} maxLength={500} placeholder="ex.: reta final depois do dia 15" />
              </label>
              <button type="button" className="primary-button" onClick={submitPlan} disabled={savePlan.isPending || !brand}>
                <Save size={14} /> {savePlan.isPending ? 'Salvando…' : selectedPlanId ? 'Salvar nova versão' : 'Salvar plano'}
              </button>
              {selectedPlanId && (
                <button type="button" className="secondary-button" onClick={() => setSelectedPlanId(null)}>Novo plano</button>
              )}
            </div>
          </section>

          <section className="mv-card" aria-label="Planos salvos">
            <h3 className="bp-heading">Planos salvos</h3>
            {data.saved.length === 0 ? (
              <p className="mv-muted">Nenhum plano salvo para esta marca neste mês.</p>
            ) : (
              <ul className="bp-saved">
                {data.saved.map((item) => (
                  <li key={item.plan_id} className={selectedPlanId === item.plan_id ? 'is-selected' : ''}>
                    <div>
                      <strong>Plano v{item.version}</strong>{' '}
                      <StatusPill tone={item.status === 'aprovado' ? 'positive' : item.status === 'arquivado' ? 'neutral' : 'info'}>{item.status_label}</StatusPill>
                      <small>
                        {item.created_at ? formatDate(item.created_at.slice(0, 10)) : ''} · por {item.author} · verba {money(item.budget_amount)}
                        {item.totals?.planned_total ? ` · planejado ${money(item.totals.planned_total)}` : ''}
                        {item.note ? ` · ${item.note}` : ''}
                      </small>
                    </div>
                    <div className="bp-row-actions">
                      <button type="button" className="secondary-button"
                        aria-label={`Ver comparação do plano versão ${item.version}`}
                        onClick={() => setSelectedPlanId(item.plan_id)}>
                        Ver comparação
                      </button>
                      <button type="button" className="secondary-button"
                        aria-label={`Excluir plano versão ${item.version}`}
                        onClick={() => {
                          if (window.confirm('Excluir este plano da lista? O histórico continua guardado como versão excluída.')) {
                            deletePlan.mutate(item.plan_id)
                          }
                        }}>
                        Excluir
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {selectedPlanId && detailQuery.isLoading && <Skeleton lines={4} />}
            {selectedPlanId && detailQuery.isError && (
              <Callout tone="negative" title="Não foi possível abrir o plano salvo">
                {(detailQuery.error as Error | null)?.message ?? 'Erro.'}
              </Callout>
            )}
            {selectedPlanId && comparison && (
              <div className="bp-comparison">
                <h4>Plano salvo × realizado</h4>
                <p className="mv-muted">
                  Planejado para as campanhas próprias {money(comparison.totals.planned_own)}; ritmo até {comparison.days.data_to ? formatDate(comparison.days.data_to) : 'a data'} {money(comparison.totals.planned_pace)};
                  gasto real {money(comparison.totals.actual_own_spend)} (diferença {money(comparison.totals.spend_vs_pace)}); receita real {money(comparison.totals.actual_own_revenue)};
                  marca no total {money(comparison.totals.actual_brand_spend)} de gasto e {money(comparison.totals.actual_brand_revenue)} de receita.
                </p>
                <p className="mv-muted">{comparison.note}</p>
                <div className="table-wrap">
                  <table className="mv-table ab-table">
                    <thead>
                      <tr>
                        <th>Campanha</th>
                        <th className="num">Planejado no mês</th>
                        <th className="num">Ritmo até a data</th>
                        <th className="num">Gasto real</th>
                        <th className="num">Receita real</th>
                        <th className="num">ROAS real</th>
                        <th className="num">Receita esperada no plano</th>
                        <th>Situação</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.lines.map((line) => (
                        <tr key={line.campaign}>
                          <td>{line.campaign}</td>
                          <td className="num">{money(line.planned_month)}</td>
                          <td className="num">{money(line.planned_pace)}</td>
                          <td className="num">{money(line.actual_spend)}</td>
                          <td className="num">{money(line.actual_revenue)}</td>
                          <td className="num">{multiple(line.actual_roas)}</td>
                          <td className="num">{money(line.expected_revenue)}</td>
                          <td>{line.status === 'sem_plano' ? 'sem plano salvo' : line.status === 'sem_dados' ? 'sem dados no mês' : 'comparável'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {data.limits.length > 0 && (
            <section className="mv-card bp-limits" aria-label="Limites do plano">
              <h3 className="bp-heading">Limites</h3>
              <ul>
                {data.limits.map((limit) => <li key={limit}>{limit}</li>)}
              </ul>
            </section>
          )}
        </>
      )}

      <section className="mv-card" aria-label="Diário de ações">
        <h3 className="bp-heading">Diário de ações</h3>
        <p className="mv-muted">
          Registre o que você aplicou no Mercado Ads (ou planeja aplicar). É um diário manual: o sistema não altera campanhas,
          orçamentos ou ROAS na plataforma.
        </p>
        <datalist id="bp-campaign-options">
          {campaignOptions.map((campaign) => <option key={campaign} value={campaign} />)}
        </datalist>
        <form className="bp-action-form" onSubmit={(event) => { event.preventDefault(); submitAction() }}>
          <label className="bp-field">
            Campanha da ação
            <input list="bp-campaign-options" aria-label="Campanha da ação" value={actionCampaign}
              onChange={(event) => setActionCampaign(event.target.value)} placeholder="Campanha (opcional)" />
          </label>
          <label className="bp-field">
            Tipo da ação
            <select aria-label="Tipo da ação" value={actionKind} onChange={(event) => setActionKind(event.target.value as ActionKind)}>
              {ACTION_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
            </select>
          </label>
          <label className="bp-field">
            Valor
            <input className="ab-input bp-num" inputMode="decimal" aria-label="Valor da ação" value={actionAmount}
              onChange={(event) => setActionAmount(event.target.value)} placeholder="opcional" />
          </label>
          <label className="bp-field">
            Data
            <input type="date" aria-label="Data da ação" value={actionDate} onChange={(event) => setActionDate(event.target.value)} />
          </label>
          <label className="bp-field">
            Situação da ação
            <select aria-label="Situação da ação" value={actionStatus} onChange={(event) => setActionStatus(event.target.value as ActionStatus)}>
              <option value="planejada">Planejada</option>
              <option value="aplicada">Aplicada</option>
            </select>
          </label>
          <label className="bp-field bp-field--grow">
            Observação da ação
            <input aria-label="Observação da ação" value={actionNote} onChange={(event) => setActionNote(event.target.value)} maxLength={500} placeholder="ex.: orçamento diário de 180" />
          </label>
          <div className="bp-row-actions">
            <button type="submit" className="primary-button" disabled={saveAction.isPending}>
              <Save size={14} /> {saveAction.isPending ? 'Salvando…' : editingActionId ? 'Salvar correção' : 'Registrar ação'}
            </button>
            {editingActionId && (
              <button type="button" className="secondary-button" onClick={resetActionForm}>Cancelar edição</button>
            )}
          </div>
        </form>

        {actionsQuery.isLoading && <Skeleton lines={3} />}
        {actionsQuery.isError && (
          <Callout tone="negative" title="Não foi possível ler o diário">
            {(actionsQuery.error as Error | null)?.message ?? 'Erro.'}{' '}
            <button type="button" className="link-button" onClick={() => void actionsQuery.refetch()}>Tentar de novo</button>
          </Callout>
        )}
        {actionsQuery.data && actionsQuery.data.actions.length === 0 && (
          <p className="mv-muted">Nenhuma ação registrada para esta marca neste mês.</p>
        )}
        {actionsQuery.data && actionsQuery.data.actions.length > 0 && (
          <div className="table-wrap">
            <table className="mv-table ab-table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Ação</th>
                  <th>Campanha</th>
                  <th className="num">Valor</th>
                  <th>Observação</th>
                  <th>Situação</th>
                  <th aria-label="Ações da linha" />
                </tr>
              </thead>
              <tbody>
                {actionsQuery.data.actions.map((action) => (
                  <tr key={action.action_id} className={editingActionId === action.action_id ? 'is-edited' : ''}>
                    <td>
                      {action.effective_date ? formatDate(action.effective_date) : formatDate(action.created_at.slice(0, 10))}
                      <small>v{action.version} · por {action.author}</small>
                    </td>
                    <td>{action.kind_label}</td>
                    <td>{action.campaign ?? 'Marca inteira'}</td>
                    <td className="num">{action.amount ? money(action.amount) : '—'}</td>
                    <td>{action.note ?? '—'}</td>
                    <td><StatusPill tone={action.status === 'aplicada' ? 'positive' : 'info'}>{action.status === 'aplicada' ? 'Aplicada' : 'Planejada'}</StatusPill></td>
                    <td>
                      <div className="bp-row-actions">
                        <button type="button" className="secondary-button"
                          aria-label={`Editar ação ${action.kind_label}${action.campaign ? ` ${action.campaign}` : ''}`}
                          onClick={() => editAction(action)}>
                          Editar
                        </button>
                        <button type="button" className="secondary-button"
                          aria-label={`Excluir ação ${action.kind_label}${action.campaign ? ` ${action.campaign}` : ''}`}
                          onClick={() => {
                            if (window.confirm('Excluir esta ação da lista? O histórico continua guardado como versão excluída.')) {
                              deleteAction.mutate(action.action_id)
                            }
                          }}>
                          Excluir
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  )
}
