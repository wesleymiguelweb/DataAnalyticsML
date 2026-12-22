import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckSquare,
  Plus,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  UploadCloud,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { formatDate, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { useThemeMode } from '../../lib/theme'
import { Chart } from '../../design-system/Chart'
import { ChartStoryFrame } from '../../design-system/ChartStoryFrame'
import { Button } from '../../design-system/Button'
import { EmptyState, Skeleton } from '../../design-system/primitives'
import { SkuDetailDrawer } from '../skus/SkuDetailDrawer'
import { YoYImportWizard } from './YoYImportWizard'
import {
  buildYoYEvolutionOption,
  buildYoYSimulatorOption,
  buildYoYSkuMatrixOption,
  buildYoYWaterfallOption,
} from './yoyCharts'
import {
  CATEGORY_LABELS,
  CHANNEL_FILTER_LABELS,
  type YoYChannelFilter,
  type YoYChecklistCategory,
  type YoYChecklistItem,
  type YoYComparisonMode,
  type YoYComparisonResponse,
  type YoYGoalSimulationResult,
  type YoYListingTierFilter,
  type YoYLogisticFilter,
  type YoYRecommendedAction,
} from './types'
import './YoYCentral.css'

type Props = { onNavigate?: (view: string) => void }
type ActiveTab = 'actions' | 'checklist' | 'simulator' | 'skus'

const fmtBrl = (v: number) => formatMoney(v.toFixed(2), 'BRL')
const fmtPct = (v: number, signed = true) => formatPercent(v.toFixed(1), { decimals: 1, signed })

const MODE_OPTIONS: Array<{ id: YoYComparisonMode; label: string }> = [
  { id: 'same_window', label: 'Mesma janela' },
  { id: 'month_run_rate', label: 'Mês civil + ritmo' },
  { id: 'quarterly_seasonal', label: 'Trimestral / sazonal' },
]

export function YoYCentralView({ onNavigate }: Props) {
  const qc = useQueryClient()
  const themeMode = useThemeMode()

  const [mode, setMode] = useState<YoYComparisonMode>('quarterly_seasonal')
  const [channel, setChannel] = useState<YoYChannelFilter>('all')
  const [listingTier, setListingTier] = useState<YoYListingTierFilter>('all')
  const [logisticType, setLogisticType] = useState<YoYLogisticFilter>('all')
  const [brand, setBrand] = useState<string>('all')
  const [searchInput, setSearchInput] = useState('')
  const [searchApplied, setSearchApplied] = useState('')
  const [activeTab, setActiveTab] = useState<ActiveTab>('actions')
  const [wizardOpen, setWizardOpen] = useState(false)
  const [selectedSku, setSelectedSku] = useState<string | null>(null)
  const [selectedActionKeys, setSelectedActionKeys] = useState<string[]>([])

  // Simulator controls
  const [growthTargetPct, setGrowthTargetPct] = useState(15)
  const [targetFullSharePct, setTargetFullSharePct] = useState(42)
  const [plannedAdsPct, setPlannedAdsPct] = useState(7)

  // Checklist form
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [newTaskCategory, setNewTaskCategory] = useState<YoYChecklistCategory>('recuperacao')
  const [newTaskGoal, setNewTaskGoal] = useState('')

  useEffect(() => {
    const t = window.setTimeout(() => setSearchApplied(searchInput.trim()), 250)
    return () => window.clearTimeout(t)
  }, [searchInput])

  const comparisonQuery = useQuery({
    queryKey: ['yoy-comparison', mode, channel, listingTier, logisticType, brand, searchApplied],
    queryFn: () => {
      const qs = new URLSearchParams({ mode, channel })
      if (listingTier !== 'all') qs.set('listing_tier', listingTier)
      if (logisticType !== 'all') qs.set('logistic_type', logisticType)
      if (brand !== 'all') qs.set('brand', brand)
      if (searchApplied) qs.set('search', searchApplied)
      return api<YoYComparisonResponse>(`/api/v1/yoy/comparison?${qs.toString()}`)
    },
  })

  const checklistQuery = useQuery({
    queryKey: ['yoy-checklist'],
    queryFn: () => api<{ items: YoYChecklistItem[]; total: number; done: number }>('/api/v1/yoy/checklist'),
  })

  const data = comparisonQuery.data

  const simQuery = useQuery({
    queryKey: ['yoy-simulate', data?.priorYear ?? 0, channel, growthTargetPct, targetFullSharePct, plannedAdsPct],
    enabled: Boolean(data?.hasHistoricalData),
    queryFn: () =>
      api<YoYGoalSimulationResult>('/api/v1/yoy/simulate', {
        method: 'POST',
        body: JSON.stringify({
          priorYear: data?.priorYear ?? undefined,
          channel,
          growthTargetPct,
          targetFullSharePct,
          plannedAdsPct,
        }),
      }),
  })

  const promoteMutation = useMutation({
    mutationFn: (items: YoYRecommendedAction[]) =>
      api<{ promoted: Array<{ sourceKey: string; actionId: string; status: 'created' | 'existing' }> }>(
        '/api/v1/yoy/actions/promote',
        { method: 'POST', body: JSON.stringify({ items }) },
      ),
    onSuccess: (res) => {
      const createdCount = res.promoted.filter((p) => p.status === 'created').length
      toast.success(
        createdCount > 0
          ? `${createdCount} ${createdCount === 1 ? 'ação enviada' : 'ações enviadas'} para o Quadro de Growth.`
          : 'Essas ações já estão abertas no Quadro de Growth.',
      )
      setSelectedActionKeys([])
      void qc.invalidateQueries({ queryKey: ['yoy-comparison'] })
      void qc.invalidateQueries({ queryKey: ['growth'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao enviar ações.'),
  })

  const addChecklistMutation = useMutation({
    mutationFn: (payload: {
      title: string
      category: YoYChecklistCategory
      goalMetric?: string | null
      targetLabel?: string | null
    }) =>
      api<YoYChecklistItem>('/api/v1/yoy/checklist', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setNewTaskTitle('')
      setNewTaskGoal('')
      toast.success('Tarefa adicionada ao checklist semanal.')
      void qc.invalidateQueries({ queryKey: ['yoy-checklist'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao adicionar tarefa.'),
  })

  const toggleChecklistMutation = useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean }) =>
      api<YoYChecklistItem>(`/api/v1/yoy/checklist/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ done }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['yoy-checklist'] }),
  })

  const deleteChecklistMutation = useMutation({
    mutationFn: (id: string) => api(`/api/v1/yoy/checklist/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['yoy-checklist'] }),
  })

  const evolutionOption = useMemo(() => {
    if (!data?.hasHistoricalData || !data.priorYear) return null
    return buildYoYEvolutionOption({
      points: data.series,
      priorYear: data.priorYear,
      hasCurrent: data.currentDataAvailable,
      mode: data.mode,
      themeMode,
    })
  }, [data, themeMode])

  const waterfallOption = useMemo(() => {
    if (!data?.hasHistoricalData) return null
    return buildYoYWaterfallOption({ steps: data.waterfall, themeMode })
  }, [data, themeMode])

  const matrixOption = useMemo(() => {
    if (!data?.hasHistoricalData || !data.priorYear) return null
    return buildYoYSkuMatrixOption({
      skus: data.skus,
      priorYear: data.priorYear,
      hasCurrent: data.currentDataAvailable,
      themeMode,
    })
  }, [data, themeMode])

  const simulatorOption = useMemo(() => {
    if (!simQuery.data) return null
    return buildYoYSimulatorOption({ simulation: simQuery.data, themeMode })
  }, [simQuery.data, themeMode])

  const toggleActionSelection = (key: string) => {
    setSelectedActionKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const handleBulkPromote = () => {
    if (!data) return
    const items = data.recommendations.filter((r) => selectedActionKeys.includes(r.sourceKey))
    if (items.length === 0) return
    promoteMutation.mutate(items)
  }

  const handleSaveSimGoalToChecklist = () => {
    const sim = simQuery.data
    if (!sim) return
    addChecklistMutation.mutate({
      title: `Meta YoY +${growthTargetPct}%: atingir ${fmtBrl(sim.targetDailyAvgRevenue)}/dia`,
      category: 'escala',
      targetLabel: CHANNEL_FILTER_LABELS[channel],
      goalMetric: `${fmtBrl(sim.targetAnnualRevenue)} / ano (${targetFullSharePct}% Full)`,
    })
    setActiveTab('checklist')
  }

  const checklistItems = checklistQuery.data?.items ?? []
  const checklistDone = checklistQuery.data?.done ?? 0
  const checklistPct = checklistItems.length > 0 ? Math.round((checklistDone / checklistItems.length) * 100) : 0

  return (
    <div className="content yoy-view">
      <header className="yoy-head">
        <div className="yoy-head__copy">
          <h1 className="yoy-head__title">Comparativo Anual (YoY)</h1>
          <div className="yoy-head__meta">
            <span>Mercado Livre (Clássico, Full e Conta 02)</span>
            {data?.priorYear && (
              <>
                <span aria-hidden="true">·</span>
                <span>Base {data.priorYear}: {formatDate(data.priorWindow.from)} a {formatDate(data.priorWindow.to)}</span>
              </>
            )}
            {data?.batchSummary && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatInteger(data.batchSummary.rowsValidMl)} linhas ML</span>
              </>
            )}
          </div>
        </div>
        <div className="yoy-head__actions">
          <Button variant="secondary" onClick={() => onNavigate?.('growth')}>
            Ações de Growth
            <ArrowUpRight size={14} aria-hidden="true" />
          </Button>
          <Button variant="primary" onClick={() => setWizardOpen(true)}>
            <UploadCloud size={15} aria-hidden="true" />
            {data?.hasHistoricalData ? 'Atualizar base histórica' : 'Importar base histórica'}
          </Button>
        </div>
      </header>

      {comparisonQuery.isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Skeleton lines={3} />
          <Skeleton lines={6} />
        </div>
      )}

      {!comparisonQuery.isLoading && data && !data.hasHistoricalData && (
        <div className="yoy-panel">
          <EmptyState
            icon={<UploadCloud size={28} aria-hidden="true" />}
            title="Importe sua planilha histórica de 2025 para ativar a Central YoY"
            description="Aceita XLSX e CSV (até 60 MB, incluindo arquivos Excel salvos como .csv). O sistema filtra apenas os canais Mercado Livre (Clássico, Meli Full e Conta 02), reconcilia pedidos únicos e conecta os desvios diretamente ao Quadro de Growth e ao Checklist Semanal."
            action={
              <Button variant="primary" onClick={() => setWizardOpen(true)}>
                <UploadCloud size={15} aria-hidden="true" />
                Importar base histórica
              </Button>
            }
          />
        </div>
      )}

      {!comparisonQuery.isLoading && data && data.hasHistoricalData && (
        <>
          <section className="yoy-toolbar" aria-label="Filtros da comparação anual">
            <div className="yoy-toolbar__group">
              <div className="cg-segmented" role="tablist" aria-label="Critério temporal">
                {MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={mode === opt.id}
                    className={mode === opt.id ? 'is-active' : ''}
                    onClick={() => setMode(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="cg-segmented" role="tablist" aria-label="Canal Mercado Livre">
                {(['all', 'ml_classic', 'ml_full', 'ml_02'] as YoYChannelFilter[]).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    role="tab"
                    aria-selected={channel === ch}
                    className={channel === ch ? 'is-active' : ''}
                    onClick={() => setChannel(ch)}
                  >
                    {CHANNEL_FILTER_LABELS[ch]}
                  </button>
                ))}
              </div>
              <div className="cg-segmented" role="tablist" aria-label="Tipo de anúncio ML">
                {([
                  { id: 'all', label: 'Tipo: Todos' },
                  { id: 'classic', label: 'Clássico' },
                  { id: 'premium', label: 'Premium' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={listingTier === opt.id}
                    className={listingTier === opt.id ? 'is-active' : ''}
                    onClick={() => setListingTier(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="cg-segmented" role="tablist" aria-label="Logística ML">
                {([
                  { id: 'all', label: 'Log.: Todos' },
                  { id: 'full', label: 'Full' },
                  { id: 'non_full', label: 'Não-Full' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={logisticType === opt.id}
                    className={logisticType === opt.id ? 'is-active' : ''}
                    onClick={() => setLogisticType(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="yoy-toolbar__group">
              <select
                className="yoy-select"
                aria-label="Filtrar por marca"
                value={brand}
                onChange={(ev) => setBrand(ev.target.value)}
              >
                <option value="all">Todas as marcas ({data.availableBrands.length})</option>
                {data.availableBrands.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
              <div className="yoy-search-wrap">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  className="yoy-input"
                  placeholder="Buscar SKU, EAN ou descrição"
                  value={searchInput}
                  onChange={(ev) => setSearchInput(ev.target.value)}
                />
              </div>
            </div>
          </section>

          {/* 4-column comparative KPI strip */}
          <section className="yoy-kpi-grid" aria-label="Indicadores comparativos YoY">
            {data.kpis.map((kpi) => {
              const displayCurrent =
                kpi.currentValue !== null
                  ? kpi.unit === 'currency'
                    ? fmtBrl(kpi.currentValue)
                    : kpi.unit === 'percent'
                      ? `${kpi.currentValue.toFixed(1)}%`
                      : formatInteger(kpi.currentValue)
                  : kpi.priorValue !== null
                    ? kpi.unit === 'currency'
                      ? fmtBrl(kpi.priorValue)
                      : kpi.unit === 'percent'
                        ? `${kpi.priorValue.toFixed(1)}%`
                        : formatInteger(kpi.priorValue)
                    : '—'
              const deltaClass =
                kpi.deltaPct === null ? 'yoy-delta--muted' : kpi.deltaPct >= 0 ? 'yoy-delta--pos' : 'yoy-delta--neg'
              return (
                <article key={kpi.id} className="yoy-kpi">
                  <span className="yoy-kpi__label">{kpi.label}</span>
                  <strong className="yoy-kpi__value">{displayCurrent}</strong>
                  <div className="yoy-kpi__sub">
                    {kpi.currentValue !== null && kpi.priorValue !== null ? (
                      <>
                        <span className={deltaClass}>
                          {kpi.deltaPct !== null ? fmtPct(kpi.deltaPct, true) : '—'}
                        </span>
                        <span>
                          vs {data.priorYear}:{' '}
                          {kpi.unit === 'currency'
                            ? fmtBrl(kpi.priorValue)
                            : kpi.unit === 'percent'
                              ? `${kpi.priorValue.toFixed(1)}%`
                              : formatInteger(kpi.priorValue)}
                        </span>
                      </>
                    ) : (
                      <span>
                        {kpi.qualityStatus === 'unavailable'
                          ? 'Sem abertura no relatório atual'
                          : `Base ${data.priorYear}`}
                      </span>
                    )}
                  </div>
                  {kpi.note && (
                    <span style={{ fontSize: 12, color: 'var(--ds-text-faint)', lineHeight: 1.35 }}>
                      {kpi.note}
                    </span>
                  )}
                </article>
              )
            })}
          </section>

          {/* Alerts */}
          {data.alerts.length > 0 && (
            <section className="yoy-alerts" aria-label="Alertas de desvio e participação">
              {data.alerts.map((al) => (
                <div key={al.id} className="yoy-alert-row">
                  <div className="yoy-alert-row__copy">
                    {al.severity === 'opportunity' ? (
                      <TrendingUp size={18} color="var(--ds-positive)" style={{ marginTop: 2, flexShrink: 0 }} aria-hidden="true" />
                    ) : al.severity === 'critical' ? (
                      <TrendingDown size={18} color="var(--ds-negative)" style={{ marginTop: 2, flexShrink: 0 }} aria-hidden="true" />
                    ) : (
                      <AlertTriangle size={18} color="var(--ds-warning, #d97706)" style={{ marginTop: 2, flexShrink: 0 }} aria-hidden="true" />
                    )}
                    <div>
                      <p className="yoy-alert-row__title">{al.title}</p>
                      <p className="yoy-alert-row__desc">
                        {al.detail} <strong>Próximo passo:</strong> {al.actionHint}
                      </p>
                    </div>
                  </div>
                  <div className="yoy-alert-row__side">
                    <span
                      className={
                        al.severity === 'opportunity'
                          ? 'yoy-delta--pos'
                          : al.severity === 'critical'
                            ? 'yoy-delta--neg'
                            : 'yoy-delta--muted'
                      }
                      style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                    >
                      {al.deltaLabel}
                    </span>
                    {al.targetType === 'sku' && al.targetId && (
                      <Button variant="secondary" onClick={() => setSelectedSku(al.targetId)}>
                        Abrir SKU
                      </Button>
                    )}
                    {al.category === 'missing_cogs' && (
                      <Button variant="secondary" onClick={() => onNavigate?.('planning')}>
                        Cadastrar CMV
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </section>
          )}

          {/* Charts: Evolution + Waterfall */}
          <div className="yoy-charts-grid">
            <ChartStoryFrame
              eyebrow="Trajetória comparativa"
              title={`Evolução de receita ML (${data.priorYear} vs atual)`}
              finding={
                data.currentDataAvailable
                  ? mode === 'month_run_rate'
                    ? 'A linha pontilhada projeta o fechamento do mês atual pelo ritmo diário apurado.'
                    : 'Compare picos sazonais (★) e janelas abaixo do ano anterior para agir cedo.'
                  : `Exibindo curva sazonal real de ${data.priorYear}. Importe vendas atuais para sobrepor a linha comparativa.`
              }
              sourceLabel={`Base histórica ${data.priorYear} (${data.batchSummary?.sheetName ?? 'ML'}) + Vendas ML`}
              dataAsOf={data.dataAsOfCurrent ?? data.dataAsOfPrior}
              coverageStatus={data.currentDataAvailable ? 'partial_actual' : 'unavailable'}
              nextStep={{
                label: 'Simular meta anual',
                onClick: () => setActiveTab('simulator'),
              }}
              tableData={{
                caption: 'Série comparativa YoY de receita',
                columns: ['Período', `Base ${data.priorYear}`, 'Atual', 'Ritmo projetado'],
                rows: data.series.map((p) => [
                  p.label,
                  fmtBrl(p.priorRevenue),
                  p.currentRevenue !== null ? fmtBrl(p.currentRevenue) : '—',
                  p.projectedRevenue !== null ? fmtBrl(p.projectedRevenue) : '—',
                ]),
              }}
            >
              {evolutionOption && (
                <Chart
                  key={`yoy-evo-${mode}-${channel}-${themeMode}`}
                  label={`Evolução de receita ML ${data.priorYear} vs atual`}
                  option={evolutionOption}
                  style={{ height: 310, width: '100%' }}
                />
              )}
            </ChartStoryFrame>

            <ChartStoryFrame
              eyebrow="Decomposição da diferença"
              title={data.currentDataAvailable ? 'Ponte de variação (Waterfall)' : `Composição ML por canal (${data.priorYear})`}
              finding={
                data.currentDataAvailable
                  ? 'Separa o ganho/perda em volume, preço médio, SKUs novos e itens parados.'
                  : 'Mostra o peso real de Clássico, Meli Full e Conta 02 na receita de referência.'
              }
              sourceLabel={`Base histórica ${data.priorYear}`}
              dataAsOf={data.dataAsOfPrior}
              nextStep={{
                label: 'Ver plano de ação',
                onClick: () => setActiveTab('actions'),
              }}
              tableData={{
                caption: 'Ponte de variação YoY',
                columns: ['Componente', 'Valor'],
                rows: data.waterfall.map((w) => [w.label, fmtBrl(w.value)]),
              }}
            >
              {waterfallOption && (
                <Chart
                  key={`yoy-wf-${mode}-${channel}-${themeMode}`}
                  label="Ponte de variação de receita YoY"
                  option={waterfallOption}
                  style={{ height: 310, width: '100%' }}
                />
              )}
            </ChartStoryFrame>
          </div>

          {/* Interactive SKU Matrix */}
          <ChartStoryFrame
            eyebrow="Diagnóstico de portfólio"
            title="Matriz de SKUs (clique em uma bolha para abrir detalhes e simulador)"
            finding={`Top ${Math.min(60, data.skus.length)} SKUs do recorte. Priorize recuperação nos itens de maior receita em ${data.priorYear}.`}
            sourceLabel={`Base histórica ${data.priorYear} vinculada por SKU/EAN`}
            dataAsOf={data.dataAsOfCurrent ?? data.dataAsOfPrior}
            nextStep={{
              label: 'Explorar tabela completa',
              onClick: () => setActiveTab('skus'),
            }}
          >
            {matrixOption && (
              <Chart
                key={`yoy-mat-${mode}-${channel}-${brand}-${themeMode}`}
                label="Matriz de SKUs por receita anterior e atual"
                option={matrixOption}
                style={{ height: 330, width: '100%' }}
                onEvents={{
                  click: (params: unknown) => {
                    const sku = (params as { data?: { skuRow?: { sku?: string } } })?.data?.skuRow?.sku
                    if (sku) setSelectedSku(sku)
                  },
                }}
              />
            )}
          </ChartStoryFrame>

          <p className="yoy-note" style={{ margin: 0 }}>{data.financialUnavailableNote}</p>

          {/* Operational bottom tabs */}
          <div className="yoy-tabs" role="tablist" aria-label="Plano de ação e ferramentas YoY">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'actions'}
              className={`yoy-tab ${activeTab === 'actions' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('actions')}
            >
              Plano de Ação (Growth) · {data.recommendations.length}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'checklist'}
              className={`yoy-tab ${activeTab === 'checklist' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('checklist')}
            >
              Checklist Semanal · {checklistDone}/{checklistItems.length}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'simulator'}
              className={`yoy-tab ${activeTab === 'simulator' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('simulator')}
            >
              Simulador de Meta Anual
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'skus'}
              className={`yoy-tab ${activeTab === 'skus' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('skus')}
            >
              Detalhe por SKU e Marca · {data.skuTotalCount}
            </button>
          </div>

          {activeTab === 'actions' && (
            <section className="yoy-panel">
              <div className="yoy-panel__head">
                <div>
                  <h2 className="yoy-panel__title">Ações recomendadas a partir de {data.priorYear}</h2>
                  <p className="yoy-panel__subtitle">
                    Envie desvios selecionados diretamente para o Quadro de Growth (sem duplicar ações abertas).
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    variant="primary"
                    disabled={selectedActionKeys.length === 0 || promoteMutation.isPending}
                    onClick={handleBulkPromote}
                  >
                    Enviar selecionadas ({selectedActionKeys.length})
                  </Button>
                </div>
              </div>
              <div className="yoy-table-wrap">
                <table className="yoy-table">
                  <thead>
                    <tr>
                      <th style={{ width: 36 }} aria-label="Selecionar" />
                      <th>Ação recomendada</th>
                      <th>Alvo</th>
                      <th>Prioridade</th>
                      <th className="is-num">Impacto est.</th>
                      <th className="is-num">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recommendations.map((rec) => {
                      const alreadyPromoted = Boolean(rec.promotedActionId)
                      return (
                        <tr key={rec.sourceKey}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Selecionar ${rec.title}`}
                              checked={selectedActionKeys.includes(rec.sourceKey)}
                              disabled={alreadyPromoted}
                              onChange={() => toggleActionSelection(rec.sourceKey)}
                            />
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{rec.title}</div>
                            <div style={{ fontSize: 12, color: 'var(--ds-text-muted)', marginTop: 2 }}>{rec.hypothesis}</div>
                          </td>
                          <td>
                            {rec.targetType === 'sku' && rec.targetId ? (
                              <button type="button" className="yoy-link-btn" onClick={() => setSelectedSku(rec.targetId)}>
                                {rec.targetLabel}
                              </button>
                            ) : (
                              rec.targetLabel
                            )}
                          </td>
                          <td style={{ textTransform: 'capitalize' }}>{rec.priority}</td>
                          <td className="is-num">
                            {rec.impactRevenueEstimate !== null ? fmtBrl(rec.impactRevenueEstimate) : '—'}
                          </td>
                          <td className="is-num">
                            {alreadyPromoted ? (
                              <button type="button" className="yoy-link-btn" onClick={() => onNavigate?.('growth')}>
                                No quadro
                              </button>
                            ) : (
                              <Button
                                variant="secondary"
                                disabled={promoteMutation.isPending}
                                onClick={() => promoteMutation.mutate([rec])}
                              >
                                Enviar
                              </Button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'checklist' && (
            <section className="yoy-panel">
              <div className="yoy-panel__head">
                <div>
                  <h2 className="yoy-panel__title">Checklist semanal de execução</h2>
                  <p className="yoy-panel__subtitle">
                    {checklistDone} de {checklistItems.length} tarefas concluídas ({checklistPct}%). Persistido localmente.
                  </p>
                </div>
              </div>

              <div className="yoy-progress" aria-label={`Progresso semanal: ${checklistPct}%`}>
                <div className="yoy-progress__fill" style={{ width: `${checklistPct}%` }} />
              </div>

              <form
                className="yoy-checklist-form"
                onSubmit={(ev) => {
                  ev.preventDefault()
                  if (!newTaskTitle.trim()) return
                  addChecklistMutation.mutate({
                    title: newTaskTitle.trim(),
                    category: newTaskCategory,
                    goalMetric: newTaskGoal.trim() || null,
                    targetLabel: CHANNEL_FILTER_LABELS[channel],
                  })
                }}
              >
                <input
                  type="text"
                  className="yoy-input"
                  placeholder="Nova tarefa semanal (ex.: Reabastecer 26_FT300R no Full)"
                  value={newTaskTitle}
                  onChange={(ev) => setNewTaskTitle(ev.target.value)}
                />
                <select
                  className="yoy-select"
                  value={newTaskCategory}
                  onChange={(ev) => setNewTaskCategory(ev.target.value as YoYChecklistCategory)}
                >
                  {(Object.keys(CATEGORY_LABELS) as YoYChecklistCategory[]).map((cat) => (
                    <option key={cat} value={cat}>{CATEGORY_LABELS[cat]}</option>
                  ))}
                </select>
                <input
                  type="text"
                  className="yoy-input"
                  placeholder="Meta (ex.: +120 un.)"
                  value={newTaskGoal}
                  onChange={(ev) => setNewTaskGoal(ev.target.value)}
                />
                <Button type="submit" variant="primary" disabled={!newTaskTitle.trim() || addChecklistMutation.isPending}>
                  <Plus size={14} aria-hidden="true" />
                  Adicionar
                </Button>
              </form>

              {checklistItems.length === 0 ? (
                <EmptyState
                  icon={<CheckSquare size={24} aria-hidden="true" />}
                  title="Nenhuma tarefa nesta semana"
                  description="Crie tarefas acima ou use o botão 'Salvar meta no checklist' dentro do Simulador de Meta Anual."
                />
              ) : (
                <div>
                  {checklistItems.map((item) => (
                    <div key={item.id} className={`yoy-checklist-row ${item.done ? 'is-done' : ''}`}>
                      <div className="yoy-checklist-row__main">
                        <input
                          type="checkbox"
                          className="yoy-checklist-row__check"
                          checked={item.done}
                          onChange={(ev) => toggleChecklistMutation.mutate({ id: item.id, done: ev.target.checked })}
                          aria-label={`Marcar tarefa ${item.title}`}
                        />
                        <div>
                          <p className="yoy-checklist-row__title">{item.title}</p>
                          <p className="yoy-checklist-row__meta">
                            {CATEGORY_LABELS[item.category]} · {item.targetLabel} · Semana {item.weekKey}
                            {item.goalMetric ? ` · Meta: ${item.goalMetric}` : ''}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="secondary-button"
                        aria-label={`Excluir tarefa ${item.title}`}
                        onClick={() => deleteChecklistMutation.mutate(item.id)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {activeTab === 'simulator' && (
            <section className="yoy-panel">
              <div className="yoy-panel__head">
                <div>
                  <h2 className="yoy-panel__title">Simulador sazonal de meta anual</h2>
                  <p className="yoy-panel__subtitle">
                    Distribui sua meta respeitando a curva sazonal real de {data.priorYear} (Dezembro pesa mais que Fevereiro).
                  </p>
                </div>
                <Button variant="primary" onClick={handleSaveSimGoalToChecklist} disabled={!simQuery.data}>
                  Salvar meta no checklist
                </Button>
              </div>

              <div className="yoy-sim-grid">
                <div className="yoy-sim-controls">
                  <div className="yoy-slider-field">
                    <div className="yoy-slider-field__head">
                      <label htmlFor="sim-growth">Crescimento sobre {data.priorYear}</label>
                      <span className="yoy-slider-field__val">{growthTargetPct >= 0 ? `+${growthTargetPct}%` : `${growthTargetPct}%`}</span>
                    </div>
                    <input
                      id="sim-growth"
                      type="range"
                      min={-20}
                      max={100}
                      step={5}
                      value={growthTargetPct}
                      onChange={(ev) => setGrowthTargetPct(Number(ev.target.value))}
                    />
                  </div>

                  <div className="yoy-slider-field">
                    <div className="yoy-slider-field__head">
                      <label htmlFor="sim-full">Participação alvo Meli Full</label>
                      <span className="yoy-slider-field__val">{targetFullSharePct}%</span>
                    </div>
                    <input
                      id="sim-full"
                      type="range"
                      min={0}
                      max={100}
                      step={2}
                      value={targetFullSharePct}
                      onChange={(ev) => setTargetFullSharePct(Number(ev.target.value))}
                    />
                  </div>

                  <div className="yoy-slider-field">
                    <div className="yoy-slider-field__head">
                      <label htmlFor="sim-ads">Teto planejado de Ads (% receita)</label>
                      <span className="yoy-slider-field__val">{plannedAdsPct}%</span>
                    </div>
                    <input
                      id="sim-ads"
                      type="range"
                      min={0}
                      max={25}
                      step={0.5}
                      value={plannedAdsPct}
                      onChange={(ev) => setPlannedAdsPct(Number(ev.target.value))}
                    />
                  </div>

                  {simQuery.data && (
                    <p className="yoy-note" style={{ margin: 0 }}>{simQuery.data.assumptionsNote}</p>
                  )}
                </div>

                <div>
                  {simQuery.data && (
                    <>
                      <div className="yoy-sim-kpis">
                        <div className="yoy-sim-stat">
                          <span className="yoy-sim-stat__label">Meta anual ({CHANNEL_FILTER_LABELS[channel]})</span>
                          <span className="yoy-sim-stat__val">{fmtBrl(simQuery.data.targetAnnualRevenue)}</span>
                        </div>
                        <div className="yoy-sim-stat">
                          <span className="yoy-sim-stat__label">Ritmo diário médio</span>
                          <span className="yoy-sim-stat__val">{fmtBrl(simQuery.data.targetDailyAvgRevenue)}</span>
                        </div>
                        <div className="yoy-sim-stat">
                          <span className="yoy-sim-stat__label">Volume de estoque/ano</span>
                          <span className="yoy-sim-stat__val">{formatInteger(simQuery.data.targetAnnualUnits)} un.</span>
                        </div>
                        <div className="yoy-sim-stat">
                          <span className="yoy-sim-stat__label">Teto Ads (estimativa)</span>
                          <span className="yoy-sim-stat__val">{fmtBrl(simQuery.data.plannedAdsAnnualBudget)}</span>
                        </div>
                      </div>
                      {simulatorOption && (
                        <Chart
                          key={`yoy-sim-${themeMode}-${channel}`}
                          label="Curva mensal simulada de meta anual"
                          option={simulatorOption}
                          style={{ height: 290, width: '100%' }}
                        />
                      )}
                    </>
                  )}
                </div>
              </div>
            </section>
          )}

          {activeTab === 'skus' && (
            <section className="yoy-panel">
              <div className="yoy-panel__head">
                <div>
                  <h2 className="yoy-panel__title">Detalhe por SKU e Marca ({data.skuTotalCount} SKUs)</h2>
                  <p className="yoy-panel__subtitle">
                    Exibindo os primeiros {data.skus.length} SKUs por relevância/desvio. Clique no código para abrir o detalhe e simulador.
                  </p>
                </div>
              </div>
              {data.modalityCoverage && data.modalityCoverage.unlinkedCurrentRows > 0 && (
                <p className="yoy-note" style={{ margin: '0 0 12px' }}>
                  {formatInteger(data.modalityCoverage.unlinkedCurrentRows)} linha(s) atuais (
                  {fmtBrl(data.modalityCoverage.unlinkedCurrentRevenue)}) estão exibidas por código MLB com rótulo
                  &ldquo;Sem vínculo interno&rdquo;. Importe o De-Para no Catálogo ERP para consolidar por código interno.
                </p>
              )}
              <div className="yoy-table-wrap">
                <table className="yoy-table">
                  <thead>
                    <tr>
                      <th>Código interno / EAN</th>
                      <th>Marca</th>
                      <th>Vínculo / Mix</th>
                      <th className="is-num">ERP / Full</th>
                      <th className="is-num">Base {data.priorYear}</th>
                      <th className="is-num">Atual</th>
                      <th className="is-num">Δ R$</th>
                      <th className="is-num">Δ%</th>
                      <th className="is-num">CMV</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.skus.map((s) => (
                      <tr key={s.sku}>
                        <td>
                          <button type="button" className="yoy-link-btn" onClick={() => setSelectedSku(s.sku)}>
                            {s.internalSku ?? s.sku}
                          </button>
                          <div style={{ fontSize: 12, color: 'var(--ds-text-faint)', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {s.ean ? `EAN ${s.ean} · ` : ''}{s.description}
                          </div>
                        </td>
                        <td>{s.brand}</td>
                        <td>
                          <div style={{ color: s.matchStatus === 'unlinked_mlb' ? 'var(--ds-negative)' : undefined }}>
                            {s.matchLabel ?? (
                              s.matchStatus === 'matched_sku'
                                ? 'SKU exato'
                                : s.matchStatus === 'matched_ean'
                                  ? 'Vínculo por EAN'
                                  : s.matchStatus === 'unlinked_mlb'
                                    ? 'Sem vínculo interno'
                                    : s.matchStatus === 'only_prior'
                                      ? `Só em ${data.priorYear}`
                                      : 'Novo atual'
                            )}
                          </div>
                          {(s.fullSharePct != null || s.premiumSharePct != null) && (
                            <div style={{ fontSize: 11, color: 'var(--ds-text-faint)' }}>
                              {s.fullSharePct != null ? `Full ${Math.round(s.fullSharePct)}%` : ''}
                              {s.fullSharePct != null && s.premiumSharePct != null ? ' · ' : ''}
                              {s.premiumSharePct != null ? `Prem. ${Math.round(s.premiumSharePct)}%` : ''}
                            </div>
                          )}
                        </td>
                        <td className="is-num">
                          <span style={{ color: s.erpStock != null && s.erpStock <= 0 ? 'var(--ds-negative)' : undefined }}>
                            {s.erpStock != null ? `${formatInteger(s.erpStock)}` : '—'}
                          </span>
                          {' / '}
                          <span style={{ color: s.meliFullStock != null && s.meliFullStock <= 0 ? 'var(--ds-negative)' : undefined }}>
                            {s.meliFullStock != null ? `${formatInteger(s.meliFullStock)}` : '—'}
                          </span>
                        </td>
                        <td className="is-num">{fmtBrl(s.priorRevenue)}</td>
                        <td className="is-num">{data.currentDataAvailable ? fmtBrl(s.currentRevenue) : '—'}</td>
                        <td className={`is-num ${!data.currentDataAvailable ? '' : s.deltaRevenue >= 0 ? 'yoy-delta--pos' : 'yoy-delta--neg'}`}>
                          {data.currentDataAvailable ? fmtBrl(s.deltaRevenue) : '—'}
                        </td>
                        <td className={`is-num ${!data.currentDataAvailable || s.deltaPct === null ? '' : s.deltaPct >= 0 ? 'yoy-delta--pos' : 'yoy-delta--neg'}`}>
                          {data.currentDataAvailable && s.deltaPct !== null ? fmtPct(s.deltaPct, true) : '—'}
                        </td>
                        <td className="is-num">{s.hasCogs ? 'OK' : 'Pendente'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      <YoYImportWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCommitted={() => {
          void qc.invalidateQueries({ queryKey: ['yoy-comparison'] })
          void qc.invalidateQueries({ queryKey: ['yoy-simulate'] })
        }}
      />

      {selectedSku && (
        <SkuDetailDrawer
          sku={selectedSku}
          onClose={() => setSelectedSku(null)}
          onOpenAnalysis={() => onNavigate?.('analysis')}
          onNavigate={onNavigate}
        />
      )}
    </div>
  )
}
