import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Database,
  GitBranch,
  Lightbulb,
  RefreshCw,
  Sigma,
  Table2,
} from 'lucide-react'
import { api } from '../../lib/api'
import { formatDate, formatDateTime, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { Callout, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import {
  DataMetricCard,
  formatTypedValue,
  type DataOutputVariable,
  type DataVariableDtype,
} from '../../components/analytics/DataMetricCard'

type ColumnSchema = {
  key: string
  label: string
  dtype: DataVariableDtype
  additive?: boolean
  align: 'left' | 'right'
}

type MissingStat = {
  key: string
  label: string
  dtype: DataVariableDtype
  missing: number
  missing_pct: string
}

type EdaColumnStat = {
  key: string
  label: string
  dtype: DataVariableDtype
  additive: boolean
  n: number
  missing: number
  missing_pct: string
  sum: string | null
  mean: string | null
  median: string | null
  std: string | null
  min: string | null
  p25: string | null
  p75: string | null
  p90: string | null
  max: string | null
  iqr: string | null
  outlier_count: number
}

type DatasetSummary = {
  key: string
  label: string
  grain: string
  kind: 'unified' | 'standardized'
  rows_in: number
  rows_out: number
  duplicates_removed: number
  null_cells: number
  completeness_pct: string | null
  outliers_total: number
  date_range: { from: string; to: string } | null
  columns: ColumnSchema[]
  missing_by_column: MissingStat[]
  eda: EdaColumnStat[]
  notes: string[]
}

type CorrelationCell = {
  x: string
  x_label: string
  y: string
  y_label: string
  n: number
  pearson_r: string | null
  spearman_rho: string | null
  strength: string
  direction: string
}

type CorrelationBlock = {
  dataset: 'by_month' | 'by_listing'
  n_max: number
  variables: Array<{ key: string; label: string }>
  pairs: CorrelationCell[]
}

type RegressionModel = {
  id: string
  label: string
  dataset: string
  x_key: string
  x_label: string
  y_key: string
  y_label: string
  status: 'ok' | 'insufficient_data'
  n: number
  slope: string | null
  intercept: string | null
  r2: string | null
  pearson_r: string | null
  equation: string | null
  interpretation: string
}

type TrendForecast = {
  status: 'ok' | 'insufficient_history'
  metric_label: string
  periods_used: number
  next_period: string | null
  last_period: string | null
  last_value: string | null
  projected_value: string | null
  band_low: string | null
  band_high: string | null
  slope_per_month: string | null
  r2: string | null
  rse: string | null
  direction: 'alta' | 'estavel' | 'queda' | 'insuficiente'
  note: string
}

type WilsonInterval = {
  id: string
  label: string
  successes: number
  trials: number
  rate_pct: string | null
  ci_low_pct: string | null
  ci_high_pct: string | null
  margin_pp: string | null
  status: 'ok' | 'unavailable'
  note: string
}

type ConcentrationStat = {
  id: string
  label: string
  dtype: DataVariableDtype
  status: 'ok' | 'unavailable'
  total_entities: number
  entities_for_80pct: number
  pct_entities_for_80pct: string | null
  top1_share_pct: string | null
  top5_share_pct: string | null
  hhi: string | null
  classification: string
  note: string
}

type InsightItem = {
  id: string
  category: string
  tone: 'positive' | 'info' | 'warning' | 'negative'
  headline: string
  evidence: string
  action: string
  source_vars: string[]
}

type DataFrameEdaPayload = {
  schema_version: string
  store_version: number
  period_independent: boolean
  generated_at: string
  active_batches: number
  total_rows_standardized: number
  total_duplicates_removed: number
  total_outliers_flagged: number
  global_completeness_pct: string | null
  date_range_global: { from: string; to: string } | null
  caveat: string
  variables: DataOutputVariable[]
  datasets: DatasetSummary[]
  correlations: {
    by_month: CorrelationBlock
    by_listing: CorrelationBlock
  }
  models: {
    regressions: RegressionModel[]
    trend_forecast: TrendForecast
    wilson_intervals: WilsonInterval[]
    concentration: ConcentrationStat[]
  }
  insights: InsightItem[]
}

type DataFramePreviewPayload = {
  schema_version: string
  store_version: number
  period_independent: boolean
  dataset: string
  label: string
  grain: string
  kind: 'unified' | 'standardized'
  columns: ColumnSchema[]
  rows: Array<Record<string, string | number | null>>
  total: number
  page: number
  page_size: number
  total_pages: number
  has_more: boolean
  sort: { by: string; dir: 'asc' | 'desc' }
}

type TabId = 'overview' | 'eda' | 'correlations' | 'models' | 'preview'

const TABS: Array<{ id: TabId; label: string; icon: typeof Database }> = [
  { id: 'overview', label: 'Variáveis & Insights', icon: Lightbulb },
  { id: 'eda', label: 'Pré-processamento & EDA', icon: Activity },
  { id: 'correlations', label: 'Correlações', icon: GitBranch },
  { id: 'models', label: 'Modelagem Matemática', icon: Sigma },
  { id: 'preview', label: 'DataFrame Padronizado', icon: Table2 },
]

function corrCellClass(rStr: string | null): string {
  if (rStr === null) return 'bg-surface-subtle text-faint'
  const r = Number(rStr)
  if (!Number.isFinite(r)) return 'bg-surface-subtle text-faint'
  const a = Math.abs(r)
  if (a < 0.15) return 'bg-surface-subtle text-muted'
  if (r > 0) {
    if (a >= 0.75) return 'bg-emerald-500/25 text-emerald-200 border-emerald-500/40'
    if (a >= 0.45) return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    return 'bg-emerald-500/10 text-emerald-300/90'
  }
  if (a >= 0.75) return 'bg-rose-500/25 text-rose-200 border-rose-500/40'
  if (a >= 0.45) return 'bg-rose-500/15 text-rose-300 border-rose-500/30'
  return 'bg-rose-500/10 text-rose-300/90'
}

export function DataFrameEdaPanel() {
  const [tab, setTab] = useState<TabId>('overview')
  const [selectedDataset, setSelectedDataset] = useState<string>('by_listing')
  const [corrDataset, setCorrDataset] = useState<'by_listing' | 'by_month'>('by_listing')
  const [previewPage, setPreviewPage] = useState(1)
  const [sortBy, setSortBy] = useState<string>('')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  const edaQuery = useQuery({
    queryKey: ['analytics-dataframe-eda'],
    queryFn: () => api<DataFrameEdaPayload>('/api/v1/analytics/dataframe/eda'),
  })

  const previewQuery = useQuery({
    queryKey: ['analytics-dataframe-preview', selectedDataset, previewPage, sortBy, sortDir],
    queryFn: () => {
      const qs = new URLSearchParams({
        dataset: selectedDataset,
        page: String(previewPage),
        page_size: '20',
        ...(sortBy ? { sort: sortBy, dir: sortDir } : {}),
      })
      return api<DataFramePreviewPayload>(`/api/v1/analytics/dataframe/preview?${qs.toString()}`)
    },
    enabled: tab === 'preview',
  })

  const data = edaQuery.data
  const activeDatasetMeta = useMemo(
    () => data?.datasets.find((d) => d.key === selectedDataset) ?? data?.datasets[0] ?? null,
    [data, selectedDataset],
  )

  const corrBlock = data?.correlations[corrDataset] ?? null
  const corrLookup = useMemo(() => {
    const map = new Map<string, CorrelationCell>()
    if (!corrBlock) return map
    for (const pair of corrBlock.pairs) {
      map.set(`${pair.x}|${pair.y}`, pair)
      map.set(`${pair.y}|${pair.x}`, pair)
    }
    return map
  }, [corrBlock])

  const handleDatasetChange = (key: string) => {
    setSelectedDataset(key)
    setPreviewPage(1)
    setSortBy('')
    setSortDir('desc')
  }

  const handleSort = (colKey: string) => {
    if (sortBy === colKey) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortBy(colKey)
      setSortDir('desc')
    }
    setPreviewPage(1)
  }

  return (
    <section
      aria-label="Pipeline DataFrame, EDA e Modelagem Estatística"
      className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Database size={16} className="shrink-0 text-info" aria-hidden="true" />
            <h2 className="m-0 text-sm font-bold text-ink">
              Pipeline DataFrame · Pré-processamento, EDA & Modelagem
            </h2>
            <StatusPill tone="info">Independente do período</StatusPill>
            {data && (
              <StatusPill tone={data.total_rows_standardized > 0 ? 'positive' : 'neutral'}>
                v{data.store_version} · {formatInteger(data.total_rows_standardized)} registros
              </StatusPill>
            )}
          </div>
          <p className="m-0 mt-1 text-xs leading-relaxed text-muted">
            Cada importação transforma automaticamente os arquivos em DataFrames tipados, remove duplicatas,
            cruza bases no mesmo grão (sem fan-out), calcula estatísticas descritivas, correlações e regressões OLS.
          </p>
        </div>

        <button
          type="button"
          className="secondary-button inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap"
          onClick={() => {
            void edaQuery.refetch()
            if (tab === 'preview') void previewQuery.refetch()
          }}
        >
          <RefreshCw size={13} className={edaQuery.isFetching ? 'animate-spin' : ''} aria-hidden="true" />
          Atualizar
        </button>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-line pb-2" role="tablist" aria-label="Etapas do pipeline DataFrame">
        {TABS.map((t) => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={
                'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ' +
                (active
                  ? 'border-brand bg-brand-soft text-brand-ink'
                  : 'border-transparent bg-transparent text-muted hover:border-line hover:bg-surface-subtle hover:text-ink')
              }
            >
              <Icon size={13} aria-hidden="true" />
              {t.label}
            </button>
          )
        })}
      </div>

      {edaQuery.isLoading && <Skeleton lines={4} />}
      {edaQuery.isError && (
        <Callout tone="negative" alert title="Não foi possível carregar o pipeline DataFrame">
          {edaQuery.error instanceof Error ? edaQuery.error.message : 'Erro desconhecido.'}
        </Callout>
      )}

      {data && tab === 'overview' && (
        <div className="flex flex-col gap-4">
          {/* Dynamic Variable Cards Grid */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold tracking-wide text-faint uppercase">
                Variáveis padronizadas em tempo real ({data.variables.length} cards)
              </span>
              {data.date_range_global && (
                <span className="text-[11px] text-muted tabular-nums">
                  Cobertura global: {formatDate(data.date_range_global.from)} a {formatDate(data.date_range_global.to)}
                  {' · '}atualizado em {formatDateTime(data.generated_at)}
                </span>
              )}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {data.variables.map((v) => (
                <DataMetricCard key={v.id} variable={v} compact />
              ))}
            </div>
          </div>

          {/* Actionable Insights */}
          <div>
            <h3 className="m-0 mb-2 text-xs font-bold tracking-wide text-faint uppercase">
              Insights estatísticos acionáveis ({data.insights.length})
            </h3>
            <div className="grid gap-2.5 md:grid-cols-2">
              {data.insights.map((ins) => {
                const tone: Tone = ins.tone
                return (
                  <article
                    key={ins.id}
                    className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface-subtle p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <StatusPill tone={tone}>{ins.category}</StatusPill>
                      <span className="text-[10px] font-medium text-faint">{ins.source_vars.join(' · ')}</span>
                    </div>
                    <strong className="text-xs leading-snug text-ink">{ins.headline}</strong>
                    <p className="m-0 text-xs leading-relaxed text-muted">{ins.evidence}</p>
                    <p className="m-0 border-t border-line pt-1.5 text-[11px] leading-snug text-info">
                      Ação sugerida: {ins.action}
                    </p>
                  </article>
                )
              })}
            </div>
          </div>

          <p className="m-0 text-[11px] leading-relaxed text-faint">{data.caveat}</p>
        </div>
      )}

      {data && tab === 'eda' && (
        <div className="flex flex-col gap-3">
          {/* Dataset switcher */}
          <div className="flex flex-wrap items-center gap-1.5">
            {data.datasets.map((ds) => {
              const active = activeDatasetMeta?.key === ds.key
              return (
                <button
                  key={ds.key}
                  type="button"
                  onClick={() => handleDatasetChange(ds.key)}
                  className={
                    'cursor-pointer rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ' +
                    (active
                      ? 'border-brand bg-brand-soft text-brand-ink'
                      : 'border-line bg-surface-subtle text-muted hover:text-ink')
                  }
                >
                  {ds.label}{' '}
                  <span className="ml-1 text-[10px] opacity-75 tabular-nums">({formatInteger(ds.rows_out)})</span>
                </button>
              )
            })}
          </div>

          {activeDatasetMeta && (
            <>
              {/* Preprocessing summary cards */}
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                <div className="rounded-lg border border-line bg-surface-subtle p-2.5">
                  <span className="block text-[10px] font-bold tracking-wide text-faint uppercase">Grão</span>
                  <strong className="mt-0.5 block text-xs text-ink">{activeDatasetMeta.grain}</strong>
                </div>
                <div className="rounded-lg border border-line bg-surface-subtle p-2.5">
                  <span className="block text-[10px] font-bold tracking-wide text-faint uppercase">Linhas (in → out)</span>
                  <strong className="mt-0.5 block text-xs text-ink tabular-nums">
                    {formatInteger(activeDatasetMeta.rows_in)} → {formatInteger(activeDatasetMeta.rows_out)}
                  </strong>
                </div>
                <div className="rounded-lg border border-line bg-surface-subtle p-2.5">
                  <span className="block text-[10px] font-bold tracking-wide text-faint uppercase">Duplicatas removidas</span>
                  <strong className="mt-0.5 block text-xs text-ink tabular-nums">
                    {formatInteger(activeDatasetMeta.duplicates_removed)}
                  </strong>
                </div>
                <div className="rounded-lg border border-line bg-surface-subtle p-2.5">
                  <span className="block text-[10px] font-bold tracking-wide text-faint uppercase">Completude</span>
                  <strong className="mt-0.5 block text-xs text-ink tabular-nums">
                    {activeDatasetMeta.completeness_pct != null ? formatPercent(activeDatasetMeta.completeness_pct, { decimals: 1 }) : '—'}
                  </strong>
                </div>
                <div className="rounded-lg border border-line bg-surface-subtle p-2.5">
                  <span className="block text-[10px] font-bold tracking-wide text-faint uppercase">Outliers IQR</span>
                  <strong className="mt-0.5 block text-xs text-warning tabular-nums">
                    {formatInteger(activeDatasetMeta.outliers_total)}
                  </strong>
                </div>
              </div>

              {activeDatasetMeta.notes.length > 0 && (
                <ul className="m-0 list-disc pl-5 text-xs leading-relaxed text-muted">
                  {activeDatasetMeta.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}

              {/* EDA Table */}
              {activeDatasetMeta.eda.length === 0 ? (
                <p className="m-0 text-xs text-muted">Sem colunas numéricas populadas neste DataFrame ainda.</p>
              ) : (
                <div className="an-table-wrap">
                  <table className="tabular-nums">
                    <thead>
                      <tr>
                        <th>Variável</th>
                        <th className="num">n</th>
                        <th className="num">Ausentes</th>
                        <th className="num">Soma</th>
                        <th className="num">Média</th>
                        <th className="num">Mediana</th>
                        <th className="num">Desvio</th>
                        <th className="num">Mín.</th>
                        <th className="num">P25</th>
                        <th className="num">P75</th>
                        <th className="num">P90</th>
                        <th className="num">Máx.</th>
                        <th className="num">IQR</th>
                        <th className="num">Outliers</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeDatasetMeta.eda.map((stat) => (
                        <tr key={stat.key}>
                          <td className="font-semibold text-ink whitespace-nowrap">
                            {stat.label}
                            {!stat.additive && (
                              <span className="ml-1.5 text-[10px] font-normal text-faint">(razão)</span>
                            )}
                          </td>
                          <td className="num">{formatInteger(stat.n)}</td>
                          <td className="num">
                            {formatInteger(stat.missing)}{' '}
                            <span className="text-faint">({formatPercent(stat.missing_pct, { decimals: 1 })})</span>
                          </td>
                          <td className="num font-semibold text-ink">
                            {stat.additive ? formatTypedValue(stat.sum, stat.dtype) : '—'}
                          </td>
                          <td className="num">{formatTypedValue(stat.mean, stat.dtype)}</td>
                          <td className="num">{formatTypedValue(stat.median, stat.dtype)}</td>
                          <td className="num">{formatTypedValue(stat.std, stat.dtype)}</td>
                          <td className="num">{formatTypedValue(stat.min, stat.dtype)}</td>
                          <td className="num">{formatTypedValue(stat.p25, stat.dtype)}</td>
                          <td className="num">{formatTypedValue(stat.p75, stat.dtype)}</td>
                          <td className="num">{formatTypedValue(stat.p90, stat.dtype)}</td>
                          <td className="num">{formatTypedValue(stat.max, stat.dtype)}</td>
                          <td className="num">{formatTypedValue(stat.iqr, stat.dtype)}</td>
                          <td className={'num ' + (stat.outlier_count > 0 ? 'font-semibold text-warning' : 'text-faint')}>
                            {formatInteger(stat.outlier_count)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {data && tab === 'correlations' && corrBlock && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCorrDataset('by_listing')}
                className={
                  'cursor-pointer rounded-md border px-2.5 py-1 text-xs font-semibold ' +
                  (corrDataset === 'by_listing'
                    ? 'border-brand bg-brand-soft text-brand-ink'
                    : 'border-line bg-surface-subtle text-muted hover:text-ink')
                }
              >
                Por anúncio (by_listing)
              </button>
              <button
                type="button"
                onClick={() => setCorrDataset('by_month')}
                className={
                  'cursor-pointer rounded-md border px-2.5 py-1 text-xs font-semibold ' +
                  (corrDataset === 'by_month'
                    ? 'border-brand bg-brand-soft text-brand-ink'
                    : 'border-line bg-surface-subtle text-muted hover:text-ink')
                }
              >
                Mensal (by_month)
              </button>
            </div>
            <span className="text-[11px] text-muted tabular-nums">
              Máx. amostra pareada: n={formatInteger(corrBlock.n_max)} · Pearson r / Spearman ρ
            </span>
          </div>

          <div className="an-table-wrap">
            <table className="tabular-nums">
              <thead>
                <tr>
                  <th>Variável</th>
                  {corrBlock.variables.map((v) => (
                    <th key={v.key} className="num">{v.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {corrBlock.variables.map((rowVar) => (
                  <tr key={rowVar.key}>
                    <td className="font-semibold text-ink whitespace-nowrap">{rowVar.label}</td>
                    {corrBlock.variables.map((colVar) => {
                      if (rowVar.key === colVar.key) {
                        return (
                          <td key={colVar.key} className="num bg-surface-subtle text-faint font-semibold">
                            1,000
                          </td>
                        )
                      }
                      const cell = corrLookup.get(`${rowVar.key}|${colVar.key}`)
                      const rVal = cell?.pearson_r ?? null
                      const title = cell
                        ? `${rowVar.label} × ${colVar.label}\nPearson r: ${cell.pearson_r ?? '—'}\nSpearman ρ: ${cell.spearman_rho ?? '—'}\nForça: ${cell.strength} (${cell.direction})\nAmostra: n=${cell.n}`
                        : ''
                      return (
                        <td
                          key={colVar.key}
                          title={title}
                          className={`num font-semibold ${corrCellClass(rVal)}`}
                        >
                          {rVal !== null ? rVal.replace('.', ',') : '—'}
                          {cell && (
                            <span className="block text-[10px] font-normal opacity-75">
                              ρ {cell.spearman_rho ? cell.spearman_rho.replace('.', ',') : '—'} · n={cell.n}
                            </span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="m-0 text-[11px] text-faint">
            Valores positivos (verde) indicam movimento na mesma direção; negativos (vermelho) indicam direção oposta.
            Correlação estatística não prova causalidade.
          </p>
        </div>
      )}

      {data && tab === 'models' && (
        <div className="flex flex-col gap-4">
          {/* Trend Forecast Card */}
          <div className="rounded-lg border border-line bg-surface-subtle p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs font-bold text-ink">{data.models.trend_forecast.metric_label} · Tendência & Projeção</strong>
              <StatusPill
                tone={
                  data.models.trend_forecast.direction === 'alta'
                    ? 'positive'
                    : data.models.trend_forecast.direction === 'queda'
                      ? 'negative'
                      : 'neutral'
                }
              >
                {data.models.trend_forecast.status === 'ok'
                  ? `Tendência de ${data.models.trend_forecast.direction}`
                  : 'Histórico insuficiente'}
              </StatusPill>
            </div>
            {data.models.trend_forecast.status === 'ok' ? (
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <span className="block text-[10px] font-bold text-faint uppercase">Projeção {data.models.trend_forecast.next_period}</span>
                  <strong className="text-base text-ink tabular-nums">
                    {formatMoney(data.models.trend_forecast.projected_value)}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-faint uppercase">Faixa 95% (±1,96·RSE)</span>
                  <strong className="text-xs text-muted tabular-nums">
                    {formatMoney(data.models.trend_forecast.band_low)} — {formatMoney(data.models.trend_forecast.band_high)}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-faint uppercase">Inclinação mensal</span>
                  <strong className="text-xs text-ink tabular-nums">
                    {formatMoney(data.models.trend_forecast.slope_per_month)}/mês
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-faint uppercase">Ajuste (R²)</span>
                  <strong className="text-xs text-ink tabular-nums">
                    {formatPercent(data.models.trend_forecast.r2, { decimals: 1 })} (n={data.models.trend_forecast.periods_used})
                  </strong>
                </div>
              </div>
            ) : null}
            <p className="m-0 mt-2 text-xs text-muted">{data.models.trend_forecast.note}</p>
          </div>

          {/* OLS Regressions */}
          <div>
            <h3 className="m-0 mb-2 text-xs font-bold tracking-wide text-faint uppercase">
              Regressões Lineares (OLS)
            </h3>
            <div className="grid gap-2.5 md:grid-cols-2">
              {data.models.regressions.map((reg) => (
                <article key={reg.id} className="rounded-lg border border-line bg-surface-subtle p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <strong className="block text-xs text-ink">{reg.label}</strong>
                      <span className="text-[11px] text-faint">{reg.x_label} → {reg.y_label} · base {reg.dataset}</span>
                    </div>
                    <StatusPill tone={reg.status === 'ok' ? 'positive' : 'neutral'}>
                      {reg.status === 'ok' ? `R² ${formatPercent(reg.r2, { decimals: 1 })}` : 'Sem base'}
                    </StatusPill>
                  </div>
                  {reg.equation && (
                    <div className="mt-2 rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink tabular-nums">
                      {reg.equation}
                    </div>
                  )}
                  <p className="m-0 mt-2 text-[11px] leading-relaxed text-muted">{reg.interpretation}</p>
                </article>
              ))}
            </div>
          </div>

          {/* Wilson 95% CIs & Concentration side by side */}
          <div className="grid gap-3 lg:grid-cols-2">
            <div>
              <h3 className="m-0 mb-2 text-xs font-bold tracking-wide text-faint uppercase">
                Intervalos de Confiança (Wilson 95%)
              </h3>
              <div className="an-table-wrap">
                <table className="tabular-nums" style={{ minWidth: 420 }}>
                  <thead>
                    <tr>
                      <th>Taxa</th>
                      <th className="num">Taxa real</th>
                      <th className="num">IC 95%</th>
                      <th className="num">Amostra</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.models.wilson_intervals.map((w) => (
                      <tr key={w.id} title={w.note}>
                        <td className="font-semibold text-ink whitespace-nowrap">{w.label}</td>
                        <td className="num font-semibold text-ink">
                          {w.rate_pct != null ? formatPercent(w.rate_pct, { decimals: 2 }) : '—'}
                        </td>
                        <td className="num text-muted">
                          {w.ci_low_pct != null && w.ci_high_pct != null
                            ? `${formatPercent(w.ci_low_pct, { decimals: 2 })} – ${formatPercent(w.ci_high_pct, { decimals: 2 })}`
                            : '—'}
                        </td>
                        <td className="num text-faint">
                          {w.trials > 0 ? `${formatInteger(w.successes)}/${formatInteger(w.trials)}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="m-0 mb-2 text-xs font-bold tracking-wide text-faint uppercase">
                Concentração Pareto 80/20 & HHI
              </h3>
              <div className="an-table-wrap">
                <table className="tabular-nums" style={{ minWidth: 420 }}>
                  <thead>
                    <tr>
                      <th>Indicador</th>
                      <th className="num">80% em</th>
                      <th className="num">Top 1 / Top 5</th>
                      <th className="num">HHI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.models.concentration.map((c) => (
                      <tr key={c.id} title={c.note}>
                        <td className="font-semibold text-ink whitespace-nowrap">
                          {c.label}
                          <span className="block text-[10px] font-normal text-faint">{c.classification}</span>
                        </td>
                        <td className="num">
                          {c.status === 'ok'
                            ? `${formatInteger(c.entities_for_80pct)} (${formatPercent(c.pct_entities_for_80pct, { decimals: 1 })})`
                            : '—'}
                        </td>
                        <td className="num">
                          {c.top1_share_pct != null
                            ? `${formatPercent(c.top1_share_pct, { decimals: 1 })} / ${formatPercent(c.top5_share_pct, { decimals: 1 })}`
                            : '—'}
                        </td>
                        <td className="num font-semibold text-ink">{c.hhi ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {data && tab === 'preview' && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {data.datasets.map((ds) => {
                const active = selectedDataset === ds.key
                return (
                  <button
                    key={ds.key}
                    type="button"
                    onClick={() => handleDatasetChange(ds.key)}
                    className={
                      'cursor-pointer rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ' +
                      (active
                        ? 'border-brand bg-brand-soft text-brand-ink'
                        : 'border-line bg-surface-subtle text-muted hover:text-ink')
                    }
                  >
                    {ds.label}
                  </button>
                )
              })}
            </div>
            {previewQuery.data && (
              <span className="text-[11px] text-muted tabular-nums">
                {formatInteger(previewQuery.data.total)} linha(s) · grão: {previewQuery.data.grain}
              </span>
            )}
          </div>

          {previewQuery.isLoading && <Skeleton lines={4} />}
          {previewQuery.isError && (
            <Callout tone="negative" alert title="Falha ao carregar linhas padronizadas">
              {previewQuery.error instanceof Error ? previewQuery.error.message : 'Erro desconhecido.'}
            </Callout>
          )}

          {previewQuery.data && previewQuery.data.rows.length === 0 && (
            <p className="m-0 text-xs text-muted">Nenhum registro disponível neste DataFrame.</p>
          )}

          {previewQuery.data && previewQuery.data.rows.length > 0 && (
            <>
              <div className="an-table-wrap">
                <table className="tabular-nums">
                  <thead>
                    <tr>
                      {previewQuery.data.columns.map((col) => {
                        const isSorted = previewQuery.data.sort.by === col.key
                        return (
                          <th
                            key={col.key}
                            className={col.align === 'right' ? 'num' : undefined}
                          >
                            <button
                              type="button"
                              onClick={() => handleSort(col.key)}
                              className={
                                'inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-bold text-inherit ' +
                                (col.align === 'right' ? 'justify-end' : '')
                              }
                            >
                              {col.label}
                              {isSorted && (
                                previewQuery.data.sort.dir === 'asc'
                                  ? <ArrowUp size={11} aria-hidden="true" />
                                  : <ArrowDown size={11} aria-hidden="true" />
                              )}
                            </button>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {previewQuery.data.rows.map((row, idx) => (
                      <tr key={idx}>
                        {previewQuery.data.columns.map((col) => {
                          const raw = row[col.key]
                          const formatted = formatTypedValue(raw, col.dtype)
                          return (
                            <td
                              key={col.key}
                              className={
                                (col.align === 'right' ? 'num ' : 'whitespace-nowrap max-w-[260px] truncate ') +
                                (raw === null || raw === undefined ? 'text-faint' : '')
                              }
                              title={col.dtype === 'text' && raw != null ? String(raw) : undefined}
                            >
                              {formatted}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span className="tabular-nums">
                  Página {previewQuery.data.page} de {previewQuery.data.total_pages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="secondary-button inline-flex items-center gap-1"
                    disabled={previewPage <= 1 || previewQuery.isFetching}
                    onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft size={13} aria-hidden="true" /> Anterior
                  </button>
                  <button
                    type="button"
                    className="secondary-button inline-flex items-center gap-1"
                    disabled={!previewQuery.data.has_more || previewQuery.isFetching}
                    onClick={() => setPreviewPage((p) => p + 1)}
                  >
                    Próxima <ChevronRight size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
