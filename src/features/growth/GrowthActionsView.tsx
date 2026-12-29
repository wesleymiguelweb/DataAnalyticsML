import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowRight,
  BarChart2,
  Columns3,
  Download,
  Eye,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import { api } from '../../lib/api'
import { formatInteger, formatMoney } from '../../lib/format'
import { originShortLabel } from '../skus/signals'
import { usePeriod } from '../period/usePeriod'
import { Callout, EmptyState, Skeleton, StatusPill } from '../../design-system/primitives'
import { CreateGrowthActionModal } from './CreateGrowthActionModal'
import { GrowthActionDrawer } from './GrowthActionDrawer'
import {
  LEVER_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  STATUS_ORDER,
  formatActionMetric,
  growthActionsToCsv,
  outcomeTone,
  type GrowthAction,
  type GrowthActionDraft,
  type GrowthBudgetOverview,
  type GrowthLever,
  type GrowthOpportunitiesResponse,
  type GrowthPriority,
  type GrowthStatus,
  type GrowthSummary,
} from './types'

type Props = { onNavigate?: (view: string) => void }

const SCENARIO_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'missing_cogs', label: 'Completar CMV' },
  { id: 'cut_ads', label: 'Conter Ads' },
  { id: 'fix_margin', label: 'Corrigir margem' },
  { id: 'stock_risk', label: 'Risco de estoque' },
  { id: 'fix_conversion', label: 'Baixa conversão' },
  { id: 'scale', label: 'Escalar' },
  { id: 'promo_ready', label: 'Promoção' },
]

export function GrowthActionsView({ onNavigate }: Props) {
  const period = usePeriod()
  const qc = useQueryClient()
  const [layout, setLayout] = useState<'board' | 'table'>('board')
  const [scenarioFilter, setScenarioFilter] = useState('all')

  // Action filters & search
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | GrowthStatus>('all')
  const [leverFilter, setLeverFilter] = useState<'all' | GrowthLever>('all')
  const [priorityFilter, setPriorityFilter] = useState<'all' | GrowthPriority>('all')
  const [outcomeFilter, setOutcomeFilter] = useState('all')
  const [showDiscarded, setShowDiscarded] = useState(false)

  // Modals / drawer
  const [modalOpen, setModalOpen] = useState(false)
  const [draft, setDraft] = useState<GrowthActionDraft | null>(null)
  const [editing, setEditing] = useState<GrowthAction | null>(null)
  const [measuring, setMeasuring] = useState<GrowthAction | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [savedWarning, setSavedWarning] = useState<string | null>(null)

  const month = period.to?.slice(0, 7) ?? period.from?.slice(0, 7) ?? undefined

  const actionsQuery = useQuery({
    queryKey: ['growth-actions', search, statusFilter, leverFilter, priorityFilter, outcomeFilter, showDiscarded],
    queryFn: () => {
      const qs = new URLSearchParams()
      if (search.trim()) qs.set('search', search.trim())
      if (statusFilter !== 'all') qs.set('status', statusFilter)
      if (leverFilter !== 'all') qs.set('lever', leverFilter)
      if (priorityFilter !== 'all') qs.set('priority', priorityFilter)
      if (outcomeFilter !== 'all') qs.set('outcome', outcomeFilter)
      qs.set('include_discarded', showDiscarded || statusFilter === 'descartada' ? 'true' : 'false')
      const q = qs.toString()
      return api<{ items: GrowthAction[]; summary: GrowthSummary }>(`/api/v1/growth/actions${q ? `?${q}` : ''}`)
    },
  })

  const oppQuery = useQuery({
    queryKey: ['growth-opportunities', period.from, period.to],
    queryFn: () => {
      const qs = new URLSearchParams()
      if (period.from) qs.set('period_from', period.from)
      if (period.to) qs.set('period_to', period.to)
      const q = qs.toString()
      return api<GrowthOpportunitiesResponse>(`/api/v1/growth/opportunities${q ? `?${q}` : ''}`)
    },
  })

  const budgetQuery = useQuery({
    queryKey: ['growth-budget', month],
    queryFn: () => api<GrowthBudgetOverview>(`/api/v1/growth/budget-overview${month ? `?month=${encodeURIComponent(month)}` : ''}`),
  })

  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: GrowthStatus }) =>
      api<GrowthAction>(`/api/v1/growth/actions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: (updated) => {
      if (updated.budget_warning) setSavedWarning(updated.budget_warning)
      void qc.invalidateQueries({ queryKey: ['growth-actions'] }, { cancelRefetch: false })
      void qc.invalidateQueries({ queryKey: ['growth-budget'] }, { cancelRefetch: false })
    },
  })

  const deleteAction = useMutation({
    mutationFn: (id: string) => api(`/api/v1/growth/actions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: (_res, id) => {
      if (selectedId === id) setSelectedId(null)
      void qc.invalidateQueries({ queryKey: ['growth-actions'] }, { cancelRefetch: false })
      void qc.invalidateQueries({ queryKey: ['growth-budget'] }, { cancelRefetch: false })
    },
  })

  const itemsData = actionsQuery.data?.items
  const actions = useMemo(() => itemsData ?? [], [itemsData])
  const summary = actionsQuery.data?.summary
  const budget = budgetQuery.data
  const selectedAction = useMemo(
    () => (selectedId ? actions.find((a) => a.action_id === selectedId) ?? null : null),
    [actions, selectedId],
  )
  const opportunities = useMemo(() => {
    const all = oppQuery.data?.items ?? []
    return scenarioFilter === 'all' ? all : all.filter((o) => o.scenario === scenarioFilter)
  }, [oppQuery.data, scenarioFilter])

  const openCreate = (nextDraft?: GrowthActionDraft | null) => {
    setSavedWarning(null)
    setMeasuring(null)
    setEditing(null)
    setDraft(nextDraft ?? null)
    setModalOpen(true)
  }

  const openEdit = (action: GrowthAction) => {
    setSavedWarning(null)
    setMeasuring(null)
    setDraft(null)
    setEditing(action)
    setModalOpen(true)
  }

  const openMeasure = (action: GrowthAction) => {
    setSavedWarning(null)
    setEditing(null)
    setDraft(null)
    setMeasuring(action)
    setModalOpen(true)
  }

  const handleExportCsv = () => {
    const csv = growthActionsToCsv(actions)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `central-acoes-growth-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  const clearFilters = () => {
    setSearch('')
    setStatusFilter('all')
    setLeverFilter('all')
    setPriorityFilter('all')
    setOutcomeFilter('all')
    setShowDiscarded(false)
  }

  const hasActiveFilters = Boolean(
    search.trim() || statusFilter !== 'all' || leverFilter !== 'all' || priorityFilter !== 'all' || outcomeFilter !== 'all' || showDiscarded,
  )

  const visibleColumns: GrowthStatus[] =
    showDiscarded || statusFilter === 'descartada' ? [...STATUS_ORDER, 'descartada'] : STATUS_ORDER

  const budgetPct = budget?.pct_used != null ? Math.min(100, Math.max(0, budget.pct_used)) : 0
  const reservedPct =
    budget?.monthly_budget && budget.monthly_budget > 0
      ? Math.min(100 - budgetPct, (budget.reserved_in_actions / budget.monthly_budget) * 100)
      : 0

  return (
    <div className="content flex flex-col gap-5">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="text-xs font-bold tracking-wider text-faint uppercase">Execução e retorno</span>
          <h1 className="m-0 mt-0.5 text-2xl font-bold tracking-tight text-ink">Central de Ações de Growth</h1>
          <p className="m-0 mt-1 max-w-2xl text-sm text-muted">
            Registre hipóteses, acompanhe orçamento alocado vs. gasto realizado, meça métrica principal + até 3 métricas de apoio (Antes × Depois) e mantenha histórico com aprendizados salvos no servidor.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            className="secondary-button whitespace-nowrap"
            onClick={handleExportCsv}
            disabled={actions.length === 0}
          >
            <Download size={14} /> Exportar CSV
          </button>
          {onNavigate && (
            <button type="button" className="secondary-button whitespace-nowrap" onClick={() => onNavigate('analysis')}>
              <BarChart2 size={14} /> Comparador A/B
            </button>
          )}
          <button type="button" className="primary-button whitespace-nowrap" onClick={() => openCreate(null)}>
            <Plus size={15} /> Nova ação
          </button>
        </div>
      </header>

      {savedWarning && (
        <Callout tone="warning" title="Alerta de orçamento ao salvar">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="m-0 text-xs">{savedWarning}</p>
            <button type="button" className="link-button text-xs font-semibold" onClick={() => setSavedWarning(null)}>
              Dispensar
            </button>
          </div>
        </Callout>
      )}

      {/* Real Budget vs Projection Strip */}
      <section aria-label="Orçamento real versus projeção" className="rounded-xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="m-0 text-base font-bold text-ink">Orçamento de Ads vs. Alocado em Ações</h2>
            <p className="m-0 mt-0.5 text-xs text-muted">
              {budget?.month ? `Competência ${budget.month}` : 'Competência atual'}
              {budget?.days_covered ? ` · ${budget.days_covered} de ${budget.days_in_month} dias cobertos` : ''}
            </p>
          </div>
          {onNavigate && (
            <button type="button" className="link-button whitespace-nowrap text-xs font-semibold" onClick={() => onNavigate('ads-budget')}>
              Gerenciar limites por campanha →
            </button>
          )}
        </div>

        {budgetQuery.isLoading ? (
          <div className="mt-3"><Skeleton lines={2} /></div>
        ) : budgetQuery.isError ? (
          <p className="m-0 mt-3 text-sm text-negative">
            Falha ao ler orçamento. <button type="button" className="link-button" onClick={() => void budgetQuery.refetch()}>Tentar de novo</button>
          </p>
        ) : budget ? (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              <div>
                <span className="block text-[11px] font-semibold text-muted">Limite mensal</span>
                <strong className="text-base font-bold tabular-nums text-ink">
                  {budget.monthly_budget != null ? formatMoney(String(budget.monthly_budget), 'BRL') : 'Não definido'}
                </strong>
              </div>
              <div>
                <span className="block text-[11px] font-semibold text-muted">Gasto efetivo (Ads)</span>
                <strong className="text-base font-bold tabular-nums text-ink">
                  {budget.spend_actual != null ? formatMoney(String(budget.spend_actual), 'BRL') : '—'}
                </strong>
              </div>
              <div>
                <span className="block text-[11px] font-semibold text-muted">Alocado em ações</span>
                <strong className="text-base font-bold tabular-nums text-info">
                  {formatMoney(String(budget.reserved_in_actions), 'BRL')}
                </strong>
              </div>
              <div>
                <span className="block text-[11px] font-semibold text-muted">Gasto nas ações</span>
                <strong className={`text-base font-bold tabular-nums ${(summary?.over_budget_count ?? 0) > 0 ? 'text-negative' : 'text-ink'}`}>
                  {formatMoney(String(budget.spent_in_actions ?? summary?.total_budget_spent ?? 0), 'BRL')}
                </strong>
              </div>
              <div>
                <span className="block text-[11px] font-semibold text-muted">Saldo livre</span>
                <strong className={`text-base font-bold tabular-nums ${
                  budget.free_balance != null && budget.free_balance < 0 ? 'text-negative' : 'text-positive'
                }`}>
                  {budget.free_balance != null ? formatMoney(String(budget.free_balance), 'BRL') : '—'}
                </strong>
              </div>
              <div>
                <span className="block text-[11px] font-semibold text-muted">Projeção do mês</span>
                <strong className={`text-base font-bold tabular-nums ${
                  budget.projected_overage != null && budget.projected_overage > 0 ? 'text-negative' : 'text-ink'
                }`}>
                  {budget.projected_spend != null ? formatMoney(String(budget.projected_spend), 'BRL') : '—'}
                </strong>
              </div>
            </div>

            {budget.monthly_budget != null && budget.monthly_budget > 0 && (
              <div className="mt-3">
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle" role="progressbar" aria-valuenow={budgetPct} aria-valuemin={0} aria-valuemax={100}>
                  <span
                    className={budget.status === 'estourado' ? 'bg-negative' : budget.status === 'atencao' ? 'bg-warning' : 'bg-positive'}
                    style={{ width: `${budgetPct}%` }}
                  />
                  {reservedPct > 0 && (
                    <span className="bg-info" style={{ width: `${reservedPct}%` }} />
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-muted tabular-nums">
                  <span>Executado: {budget.pct_used?.toFixed(1) ?? '0'}%</span>
                  {budget.reserved_in_actions > 0 && <span>· Alocado em ações: {formatMoney(String(budget.reserved_in_actions), 'BRL')}</span>}
                  {(summary?.over_budget_count ?? 0) > 0 && (
                    <span className="font-semibold text-negative">
                      · {summary?.over_budget_count} ação(ões) acima da verba alocada
                    </span>
                  )}
                  {budget.projection_pct != null && <span>· Projeção: {budget.projection_pct.toFixed(1)}%</span>}
                </div>
              </div>
            )}

            {budget.alerts.length > 0 && (
              <div className="mt-3 flex flex-col gap-2">
                {budget.alerts.map((al) => (
                  <Callout
                    key={al.title}
                    tone={al.tone === 'critical' ? 'negative' : al.tone}
                    title={al.title}
                  >
                    <p className="m-0 text-xs">{al.detail}</p>
                  </Callout>
                ))}
              </div>
            )}
          </>
        ) : null}
      </section>

      {/* Growth Actions Board / Table */}
      <section aria-label="Painel de ações" className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="m-0 text-base font-bold text-ink">Painel de ações, hipóteses e medições</h2>
            <p className="m-0 mt-0.5 text-xs text-muted tabular-nums">
              {summary?.total ?? 0} ação(ões) · {summary?.measured.wins ?? 0} melhora(s) · {summary?.measured.worsened ?? 0} queda(s) · {summary?.measured.inconclusive ?? 0} inconclusiva(s) · {summary?.by_status.descartada ?? 0} descartada(s)
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLayout('board')}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold ${
                layout === 'board' ? 'border-ink bg-ink text-on-strong' : 'border-line bg-canvas text-muted'
              }`}
            >
              <Columns3 size={13} /> Quadro
            </button>
            <button
              type="button"
              onClick={() => setLayout('table')}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold ${
                layout === 'table' ? 'border-ink bg-ink text-surface' : 'border-line bg-canvas text-muted'
              }`}
            >
              <Table2 size={13} /> Tabela
            </button>
          </div>
        </div>

        {/* Search & Filters Toolbar */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg p-2.5">
          <label className="relative min-w-[200px] flex-1">
            <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar título, SKU ou campanha…"
              className="h-8 w-full rounded-md border border-line bg-surface pr-2.5 pl-8 text-xs text-ink outline-none focus:border-info"
            />
          </label>
          <select
            aria-label="Filtrar por status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | GrowthStatus)}
            className="h-8 rounded-md border border-line bg-surface px-2 text-xs text-text"
          >
            <option value="all">Todos os status</option>
            {(Object.keys(STATUS_LABELS) as GrowthStatus[]).map((k) => (
              <option key={k} value={k}>{STATUS_LABELS[k]}</option>
            ))}
          </select>
          <select
            aria-label="Filtrar por alavanca"
            value={leverFilter}
            onChange={(e) => setLeverFilter(e.target.value as 'all' | GrowthLever)}
            className="h-8 rounded-md border border-line bg-surface px-2 text-xs text-text"
          >
            <option value="all">Todas as alavancas</option>
            {(Object.keys(LEVER_LABELS) as GrowthLever[]).map((k) => (
              <option key={k} value={k}>{LEVER_LABELS[k]}</option>
            ))}
          </select>
          <select
            aria-label="Filtrar por prioridade"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | GrowthPriority)}
            className="h-8 rounded-md border border-line bg-surface px-2 text-xs text-text"
          >
            <option value="all">Todas prioridades</option>
            {(Object.keys(PRIORITY_LABELS) as GrowthPriority[]).map((k) => (
              <option key={k} value={k}>{PRIORITY_LABELS[k]}</option>
            ))}
          </select>
          <select
            aria-label="Filtrar por resultado"
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value)}
            className="h-8 rounded-md border border-line bg-surface px-2 text-xs text-text"
          >
            <option value="all">Todos resultados</option>
            <option value="improved">Melhora</option>
            <option value="worsened">Queda</option>
            <option value="inconclusive">Inconclusiva</option>
            <option value="incomplete">Aguardando medição</option>
          </select>
          <label className="inline-flex cursor-pointer items-center gap-1.5 px-1 text-xs font-medium text-muted">
            <input
              type="checkbox"
              checked={showDiscarded}
              onChange={(e) => setShowDiscarded(e.target.checked)}
              className="rounded border-line"
            />
            Descartadas
          </label>
          {hasActiveFilters && (
            <button type="button" onClick={clearFilters} className="link-button text-xs font-semibold">
              Limpar
            </button>
          )}
        </div>

        {actionsQuery.isLoading ? (
          <Skeleton lines={4} />
        ) : actions.length === 0 ? (
          <EmptyState
            icon={<TrendingUp size={22} />}
            title={hasActiveFilters ? 'Nenhuma ação encontrada com estes filtros' : 'Nenhuma ação de Growth registrada ainda'}
            description={
              hasActiveFilters
                ? 'Ajuste a busca ou limpe os filtros para ver todas as ações registradas.'
                : 'Converta uma oportunidade abaixo ou clique em Nova ação para registrar sua hipótese, orçamento alocado e métricas Antes × Depois.'
            }
            action={
              hasActiveFilters ? (
                <button type="button" className="secondary-button" onClick={clearFilters}>
                  Limpar filtros
                </button>
              ) : (
                <button type="button" className="primary-button" onClick={() => openCreate(null)}>
                  <Plus size={14} /> Criar primeira ação
                </button>
              )
            }
          />
        ) : layout === 'board' ? (
          <div className={`grid gap-3 md:grid-cols-2 ${visibleColumns.length >= 5 ? 'xl:grid-cols-5' : 'xl:grid-cols-4'}`}>
            {visibleColumns.map((status) => {
              const colItems = actions.filter((a) => a.status === status)
              return (
                <div key={status} className="flex min-h-[180px] flex-col gap-2 rounded-lg border border-line bg-bg p-3">
                  <header className="flex items-center justify-between gap-2 pb-1">
                    <h3 className="m-0 text-xs font-bold tracking-wide text-text uppercase">{STATUS_LABELS[status]}</h3>
                    <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-muted">
                      {colItems.length}
                    </span>
                  </header>

                  {colItems.length === 0 && (
                    <p className="m-0 py-4 text-center text-xs text-faint">Sem ações nesta etapa</p>
                  )}

                  {colItems.map((action) => {
                    const overBudget =
                      action.budget_reserved != null &&
                      action.budget_spent != null &&
                      action.budget_spent > action.budget_reserved
                    return (
                      <article key={action.action_id} className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3 shadow-sm">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[11px] font-semibold text-faint">
                            {LEVER_LABELS[action.lever]} · {action.target_id ?? 'CONTA'}
                          </span>
                          <StatusPill tone={action.priority === 'alta' ? 'negative' : action.priority === 'media' ? 'warning' : 'info'}>
                            {PRIORITY_LABELS[action.priority]}
                          </StatusPill>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedId(action.action_id)}
                          className="cursor-pointer border-0 bg-transparent p-0 text-left"
                        >
                          <h4 className="m-0 text-sm font-bold text-ink hover:text-info">{action.title}</h4>
                        </button>
                        <p className="m-0 line-clamp-2 text-xs text-muted">{action.hypothesis}</p>

                        <div className="flex flex-col gap-1 rounded bg-canvas px-2.5 py-2 text-xs tabular-nums">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                            <span className="text-muted">Antes → Depois</span>
                            <strong className="whitespace-nowrap text-text">
                              {formatActionMetric(action.before_snapshot?.value, action.metric_unit)} → {formatActionMetric(action.after_snapshot?.value, action.metric_unit)}
                            </strong>
                          </div>
                          {action.target_value != null && (
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-muted">Meta</span>
                              <span className="whitespace-nowrap font-medium text-text">{formatActionMetric(action.target_value, action.metric_unit)}</span>
                            </div>
                          )}
                          {action.budget_reserved != null && (
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-muted">Alocado</span>
                              <span className="whitespace-nowrap font-semibold text-info">
                                {formatMoney(String(action.budget_reserved), 'BRL')}
                              </span>
                            </div>
                          )}
                          {action.budget_spent != null && (
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-muted">Gasto</span>
                              <span className={`whitespace-nowrap font-semibold ${overBudget ? 'text-negative' : 'text-ink'}`}>
                                {formatMoney(String(action.budget_spent), 'BRL')}
                              </span>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                            <StatusPill tone={outcomeTone(action.comparison.outcome)}>
                              {action.comparison.verdict_pt}
                            </StatusPill>
                            {(action.secondary_metrics?.length ?? 0) > 0 && (
                              <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-xs font-semibold text-muted">
                                +{action.secondary_metrics.length} apoio
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                          <select
                            aria-label={`Alterar status de ${action.title}`}
                            value={action.status}
                            onChange={(e) => updateStatus.mutate({ id: action.action_id, status: e.target.value as GrowthStatus })}
                            className="rounded border border-line bg-bg px-1.5 py-1 text-[11px] text-text"
                          >
                            {(Object.keys(STATUS_LABELS) as GrowthStatus[]).map((s) => (
                              <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                            ))}
                          </select>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Abrir detalhes de ${action.title}`}
                              className="rounded p-1 text-muted hover:bg-surface-subtle hover:text-ink"
                              onClick={() => setSelectedId(action.action_id)}
                            >
                              <Eye size={13} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Editar ${action.title}`}
                              className="rounded p-1 text-muted hover:bg-surface-2 hover:text-ink"
                              onClick={() => openEdit(action)}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className="secondary-button !px-2 !py-1 !text-[11px]"
                              onClick={() => openMeasure(action)}
                            >
                              Medir
                            </button>
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[11px] text-muted">
                  <th className="py-2 pr-3 font-semibold">Ação / Alvo</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 text-right font-semibold">Alocado / Gasto</th>
                  <th className="py-2 pr-3 text-right font-semibold">Antes → Depois</th>
                  <th className="py-2 pr-3 text-right font-semibold">Meta</th>
                  <th className="py-2 pr-3 font-semibold">Veredito</th>
                  <th className="py-2 text-right font-semibold">Ações</th>
                </tr>
              </thead>
              <tbody>
                {actions.map((a) => {
                  const overBudget =
                    a.budget_reserved != null && a.budget_spent != null && a.budget_spent > a.budget_reserved
                  return (
                    <tr key={a.action_id} className="border-b border-line-subtle hover:bg-surface-subtle">
                      <td className="py-2.5 pr-3">
                        <button
                          type="button"
                          onClick={() => setSelectedId(a.action_id)}
                          className="cursor-pointer border-0 bg-transparent p-0 text-left font-bold text-ink hover:text-info"
                        >
                          {a.title}
                        </button>
                        <span className="block text-[11px] text-muted">
                          {LEVER_LABELS[a.lever]} · {a.target_id ?? 'CONTA'} · {a.metric_label}
                          {(a.secondary_metrics?.length ?? 0) > 0 ? ` (+${a.secondary_metrics.length} apoio)` : ''}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <select
                          aria-label={`Status de ${a.title}`}
                          value={a.status}
                          onChange={(e) => updateStatus.mutate({ id: a.action_id, status: e.target.value as GrowthStatus })}
                          className="rounded border border-line bg-bg px-2 py-1 text-xs text-text"
                        >
                          {(Object.keys(STATUS_LABELS) as GrowthStatus[]).map((s) => (
                            <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                          ))}
                        </select>
                      </td>
                      <td className={`py-2.5 pr-3 text-right tabular-nums whitespace-nowrap ${overBudget ? 'font-semibold text-negative' : 'text-text'}`}>
                        {a.budget_reserved != null ? formatMoney(String(a.budget_reserved), 'BRL') : '—'}
                        {' / '}
                        {a.budget_spent != null ? formatMoney(String(a.budget_spent), 'BRL') : '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums whitespace-nowrap text-text">
                        {formatActionMetric(a.before_snapshot?.value, a.metric_unit)} →{' '}
                        <strong>{formatActionMetric(a.after_snapshot?.value, a.metric_unit)}</strong>
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums whitespace-nowrap text-muted">
                        {a.target_value != null ? formatActionMetric(a.target_value, a.metric_unit) : '—'}
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusPill tone={outcomeTone(a.comparison.outcome)}>
                          {a.comparison.verdict_pt}
                        </StatusPill>
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          aria-label={`Editar ${a.title}`}
                          className="mr-1 rounded p-1.5 text-muted hover:bg-surface-2 hover:text-ink"
                          onClick={() => openEdit(a)}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="secondary-button mr-1 !px-2 !py-1 !text-[11px]"
                          onClick={() => openMeasure(a)}
                        >
                          Medir
                        </button>
                        <button
                          type="button"
                          aria-label={`Excluir ${a.title}`}
                          className="rounded p-1.5 text-faint hover:bg-negative-soft hover:text-negative"
                          onClick={() => deleteAction.mutate(a.action_id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Opportunity Radar */}
      <section aria-label="Radar de oportunidades" className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="m-0 text-base font-bold text-ink">Radar de oportunidades</h2>
            <p className="m-0 mt-0.5 text-xs text-muted">
              Cenários detectados em {oppQuery.data?.period.label ?? 'dados importados'} · o quê, por quê, quando e como executar.
            </p>
          </div>
          <span className="text-xs font-semibold tabular-nums text-muted">
            Mostrando {Math.min(8, opportunities.length)} de {formatInteger(oppQuery.data?.total ?? 0)} oportunidade(s)
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar oportunidades por cenário">
          {SCENARIO_FILTERS.map((f) => {
            const count = f.id === 'all' ? (oppQuery.data?.total ?? 0) : (oppQuery.data?.by_scenario[f.id] ?? 0)
            if (f.id !== 'all' && count === 0) return null
            const active = scenarioFilter === f.id
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setScenarioFilter(f.id)}
                className={`whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  active ? 'border-ink bg-ink text-surface' : 'border-line bg-bg text-text hover:bg-surface-2'
                }`}
              >
                {f.label} <span className="opacity-75 tabular-nums">{count}</span>
              </button>
            )
          })}
        </div>

        {oppQuery.isLoading ? (
          <Skeleton lines={3} />
        ) : oppQuery.isError ? (
          <div className="flex items-center gap-2 text-sm text-negative">
            <AlertTriangle size={15} /> Não foi possível carregar as oportunidades.
            <button type="button" className="link-button" onClick={() => void oppQuery.refetch()}>
              <RefreshCw size={13} /> Tentar de novo
            </button>
          </div>
        ) : opportunities.length === 0 ? (
          <EmptyState
            icon={<TrendingUp size={20} />}
            title="Nenhuma oportunidade neste recorte"
            description="Importe Vendas BR, Top Vendas, Desempenho das Publicações e Ads para identificar ganhos prioritários por SKU."
            action={onNavigate ? (
              <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>
                Importar planilhas
              </button>
            ) : undefined}
          />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {opportunities.slice(0, 8).map((opp) => (
              <article key={opp.opportunity_id} className="flex flex-col gap-2 rounded-lg border border-line bg-bg p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11px] font-bold tracking-wide text-faint uppercase">
                      {opp.scenario_label} · {LEVER_LABELS[opp.lever]}
                    </span>
                    <h3 className="m-0 mt-0.5 truncate text-sm font-bold text-ink" title={opp.target_label}>
                      {opp.target_id !== 'CONTA' ? `${opp.target_id} — ` : ''}{opp.target_label}
                    </h3>
                  </div>
                  <StatusPill tone={opp.priority === 'alta' ? 'negative' : opp.priority === 'media' ? 'warning' : 'info'}>
                    {PRIORITY_LABELS[opp.priority]}
                  </StatusPill>
                </div>

                <p className="m-0 text-xs font-medium text-text">{opp.what}</p>
                <dl className="m-0 grid grid-cols-1 gap-1 text-[11px] text-muted">
                  <div><strong className="text-text">Quando:</strong> {opp.when}</div>
                  <div><strong className="text-text">Como:</strong> {opp.how}</div>
                  {opp.estimated_impact && (
                    <div><strong className="text-positive">Impacto estimado:</strong> {opp.estimated_impact}</div>
                  )}
                </dl>

                <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-2.5">
                  <span className="text-[11px] text-faint">{opp.data_origins.map(originShortLabel).join(' · ')}</span>
                  <button
                    type="button"
                    className="secondary-button whitespace-nowrap !px-2.5 !py-1 !text-xs"
                    onClick={() => openCreate(opp.action_draft)}
                  >
                    Transformar em ação <ArrowRight size={12} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <GrowthActionDrawer
        action={selectedAction}
        onClose={() => setSelectedId(null)}
        onEdit={(action) => openEdit(action)}
        onMeasure={(action) => openMeasure(action)}
        onStatusChange={(action, status) => updateStatus.mutate({ id: action.action_id, status })}
        onDelete={(action) => deleteAction.mutate(action.action_id)}
      />

      <CreateGrowthActionModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        draft={draft}
        editAction={editing}
        measureAction={measuring}
        budget={budget}
        onSaved={(saved) => {
          if (saved.budget_warning) setSavedWarning(saved.budget_warning)
        }}
      />
    </div>
  )
}
