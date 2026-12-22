import { useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Chart } from '../../design-system/Chart'
import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react'
import { z } from 'zod'
import { Callout, EmptyState, SectionHeading, SegmentedControl, Skeleton, SourceNote, StatusPill } from '../../design-system/primitives'
import { api, download, saveBlob } from '../../lib/api'
import { formatDate, formatDecimal, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { setPeriod } from '../../lib/period'
import { periodText, useDataRange, usePeriod } from '../period/usePeriod'

import { C } from '../../lib/chartTheme'
type Dataset = 'vendas' | 'ads' | 'vendas_x_ads'
type Unit = 'money' | 'count' | 'percent' | 'ratio'

const coverageSchema = z.object({
  status: z.string(),
  known_lines: z.number().optional(),
  lines: z.number().optional(),
})
const resultSchema = z.object({
  dataset: z.string(),
  dimensions: z.array(z.object({ id: z.string(), label: z.string() })),
  metrics: z.array(z.object({ id: z.string(), label: z.string(), unit: z.string(), help: z.string().nullable() })),
  rows: z.array(z.object({
    keys: z.record(z.string(), z.string().nullable()),
    label: z.string().nullable(),
    values: z.record(z.string(), z.string().nullable()),
    coverage: z.record(z.string(), coverageSchema),
  })),
  totals: z.record(z.string(), z.string().nullable()),
  totals_coverage: z.record(z.string(), coverageSchema),
  page: z.number(),
  page_size: z.number(),
  total: z.number(),
  has_more: z.boolean(),
  sort: z.object({ by: z.string(), dir: z.string() }),
  period: z.object({ from: z.string().nullable(), to: z.string().nullable() }),
  lines_used: z.object({ vendas: z.number(), ads: z.number() }),
  alignment: z.object({
    ads_from: z.string().nullable(), ads_to: z.string().nullable(),
    sales_from: z.string().nullable(), sales_to: z.string().nullable(), aligned: z.boolean(),
  }).nullable(),
  ads_excluded_periods: z.array(z.object({ from: z.string(), to: z.string() })),
  warnings: z.array(z.string()),
  calculated_at: z.string(),
})
type QueryResult = z.infer<typeof resultSchema>

type CatalogEntry = {
  dimensions: Array<{ id: string; label: string; time: boolean }>
  metrics: Array<{ id: string; label: string; unit: Unit; help: string | null }>
  filters: string[]
}
type Catalog = Record<Dataset, CatalogEntry> & { status_labels: Record<string, string> }

type Spec = {
  dataset: Dataset
  dimensions: string[]
  metrics: string[]
  sort: string | null
  sort_dir: 'asc' | 'desc'
  filters: { busca?: string; status?: string[]; venda_por_ads?: 'sim' | 'nao' | null; sku?: string[]; anuncio?: string[]; campanha?: string[] }
}

const PRESETS: Array<{ id: string; title: string; why: string; spec: Spec }> = [
  {
    id: 'mes', title: 'Faturamento por mês', why: 'Volume, ticket, cancelamento e quanto sobra de repasse mês a mês.',
    spec: { dataset: 'vendas', dimensions: ['mes'], metrics: ['faturamento_bruto', 'faturamento_liquido', 'pedidos', 'ticket_medio', 'tarifa_pct', 'frete_pct', 'cancelamento_pct', 'repasse_pct'], sort: 'mes', sort_dir: 'asc', filters: {} },
  },
  {
    id: 'semana', title: 'Faturamento por semana', why: 'Ritmo semanal para ver queda ou pico antes do fechamento do mês.',
    spec: { dataset: 'vendas', dimensions: ['semana'], metrics: ['faturamento_bruto', 'pedidos', 'unidades', 'ticket_medio', 'cancelamento_pct'], sort: 'semana', sort_dir: 'asc', filters: {} },
  },
  {
    id: 'sku', title: 'Ranking de SKUs', why: 'Quem traz o faturamento e com que peso de tarifa e frete.',
    spec: { dataset: 'vendas', dimensions: ['sku'], metrics: ['faturamento_bruto', 'unidades', 'pedidos', 'preco_medio', 'tarifa_pct', 'frete_pct', 'repasse_pct'], sort: 'faturamento_bruto', sort_dir: 'desc', filters: {} },
  },
  {
    id: 'gasto_sem_venda', title: 'Anúncios: gasto × venda', why: 'Gasto de Ads ao lado do faturamento do mesmo anúncio no mesmo período.',
    spec: { dataset: 'vendas_x_ads', dimensions: ['anuncio'], metrics: ['gasto_ads', 'faturamento_bruto', 'receita_ads', 'acos', 'tacos', 'participacao_ads', 'resultado_apos_ads'], sort: 'gasto_ads', sort_dir: 'desc', filters: {} },
  },
  {
    id: 'campanhas', title: 'Campanhas', why: 'Eficiência por campanha: custo por clique, conversão e retorno.',
    spec: { dataset: 'ads', dimensions: ['campanha'], metrics: ['gasto_ads', 'receita_ads', 'acos', 'roas', 'ctr', 'cpc', 'cvr'], sort: 'gasto_ads', sort_dir: 'desc', filters: {} },
  },
  {
    id: 'status', title: 'Cancelamentos e devoluções', why: 'Quanto do faturamento vira cancelamento, devolução ou mediação.',
    spec: { dataset: 'vendas', dimensions: ['status'], metrics: ['faturamento_bruto', 'faturamento_liquido', 'itens', 'reembolsos'], sort: 'faturamento_bruto', sort_dir: 'desc', filters: {} },
  },
  {
    id: 'ads_vs_organico', title: 'Venda por publicidade × sem', why: 'Marcação "Venda por publicidade" do próprio relatório de vendas.',
    spec: { dataset: 'vendas', dimensions: ['venda_por_ads'], metrics: ['faturamento_bruto', 'pedidos', 'ticket_medio', 'cancelamento_pct'], sort: 'faturamento_bruto', sort_dir: 'desc', filters: {} },
  },
]

const DATASET_LABELS: Record<Dataset, string> = { vendas: 'Vendas', ads: 'Ads', vendas_x_ads: 'Vendas × Ads' }
const PAGE_SIZE = 50

function formatValue(value: string | null | undefined, unit: string): string {
  if (value == null) return '—'
  if (unit === 'money') return formatMoney(value, 'BRL', '—')
  if (unit === 'percent') return formatPercent(value, { decimals: 1, unavailable: '—' })
  if (unit === 'ratio') return formatMultiple(value, '—')
  return formatDecimal(value, 0) ?? '—'
}

function keyLabel(value: string | null | undefined, dimension: string): string {
  if (value == null || value === '') {
    return dimension === 'anuncio' ? '(sem anúncio)' : dimension === 'sku' ? '(sem SKU)' : '(não informado)'
  }
  if (dimension === 'dia' || dimension === 'semana') return formatDate(value)
  if (dimension === 'mes') return `${value.slice(5, 7)}/${value.slice(0, 4)}`
  if (dimension === 'venda_por_ads') return value === 'sim' ? 'Sim' : 'Não'
  return value
}

function splitList(text: string): string[] {
  return text.split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean)
}

async function downloadCsv(spec: Spec) {
  const { blob, filename } = await download('/api/v1/query/export', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...spec, page: 1, page_size: 500 }),
  })
  saveBlob(blob, filename ?? 'consulta.csv')
}

/**
 * Consultas e cruzamentos. A tela só escolhe; o servidor filtra, agrupa, calcula e pagina.
 * Período = o do topo da tela (vale para todo o app).
 */
export function QueryView({ onNavigate, initialPreset, fixed = false }: {
  onNavigate?: (view: string) => void
  /** Consulta pronta com que a tela abre (id de PRESETS). */
  initialPreset?: string
  /** Aba de gestão: sem a grade de consultas prontas e com o montador recolhido. */
  fixed?: boolean
}) {
  const period = usePeriod()
  const catalogQuery = useDataRange()
  const catalog = catalogQuery.data as unknown as (Catalog & { data_range: { vendas: { from: string; to: string } | null; ads: Array<{ from: string; to: string }> } }) | undefined
  const startPreset = PRESETS.find((item) => item.id === initialPreset) ?? PRESETS[0]
  const [spec, setSpec] = useState<Spec>(startPreset.spec)
  const [presetId, setPresetId] = useState<string | null>(startPreset.id)
  const [builderOpen, setBuilderOpen] = useState(!fixed)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [listText, setListText] = useState('')
  const [chartMetric, setChartMetric] = useState<string | null>(null)
  const [exportError, setExportError] = useState('')

  const entry = catalog?.[spec.dataset]
  const body = useMemo(() => ({ ...spec, page, page_size: PAGE_SIZE }), [spec, page])
  const resultQuery = useQuery({
    queryKey: ['query', body],
    queryFn: () => api<unknown>('/api/v1/query', { method: 'POST', body: JSON.stringify(body) }).then((payload) => resultSchema.parse(payload)),
    placeholderData: keepPreviousData,
  })
  const result: QueryResult | undefined = resultQuery.data

  const update = (patch: Partial<Spec>) => {
    setSpec((current) => ({ ...current, ...patch }))
    setPresetId(null)
    setPage(1)
  }
  const applyPreset = (id: string) => {
    const preset = PRESETS.find((item) => item.id === id)
    if (!preset) return
    setSpec(preset.spec)
    setPresetId(id)
    setPage(1)
    setSearch('')
    setListText('')
    setChartMetric(null)
  }
  const changeDataset = (dataset: Dataset) => {
    const first = PRESETS.find((item) => item.spec.dataset === dataset)
    if (first) applyPreset(first.id)
  }
  const toggleDimension = (id: string) => {
    const has = spec.dimensions.includes(id)
    const next = has ? spec.dimensions.filter((item) => item !== id) : [...spec.dimensions, id].slice(-3)
    update({ dimensions: next, sort: next.includes(spec.sort ?? '') || spec.metrics.includes(spec.sort ?? '') ? spec.sort : spec.metrics[0] })
  }
  const toggleMetric = (id: string) => {
    const has = spec.metrics.includes(id)
    if (has && spec.metrics.length === 1) return
    const next = has ? spec.metrics.filter((item) => item !== id) : [...spec.metrics, id]
    update({ metrics: next, sort: spec.sort === id && has ? next[0] : spec.sort })
  }
  const sortBy = (id: string) => {
    update({ sort: id, sort_dir: spec.sort === id && spec.sort_dir === 'desc' ? 'asc' : 'desc' })
  }
  const applyFilters = () => {
    const ids = splitList(listText)
    const filters: Spec['filters'] = { ...spec.filters, busca: search.trim() || undefined }
    if (entry?.filters.includes('sku') && spec.dataset === 'vendas') {
      filters.sku = ids.filter((item) => !/^MLB/i.test(item))
      filters.anuncio = ids.filter((item) => /^MLB/i.test(item)).map((item) => item.toUpperCase())
    } else {
      filters.anuncio = ids.map((item) => item.toUpperCase())
    }
    update({ filters })
  }

  const timeDimension = spec.dimensions.length > 0 && ['dia', 'semana', 'mes'].includes(spec.dimensions[0])
  const chartMetricId = chartMetric && spec.metrics.includes(chartMetric) ? chartMetric : spec.metrics[0]
  const chartMeta = result?.metrics.find((metric) => metric.id === chartMetricId)
  const chartRows = useMemo(() => {
    if (!result || !timeDimension || spec.dimensions.length !== 1) return []
    return [...result.rows].sort((a, b) => String(a.keys[spec.dimensions[0]]).localeCompare(String(b.keys[spec.dimensions[0]])))
  }, [result, timeDimension, spec.dimensions])

  const salesRange = catalog?.data_range?.vendas ?? null
  const hasSales = Boolean(salesRange)
  const hasAds = (catalog?.data_range?.ads.length ?? 0) > 0
  const alignment = result?.alignment
  const statusLabels = catalog?.status_labels ?? {}

  return (
    <div className="content query-view">
      <SectionHeading
        title={fixed ? startPreset.title : 'Consultar, filtrar e cruzar'}
        description={<>{fixed && <>{startPreset.why} </>}Período: <b>{periodText(period)}</b>{period.label !== periodText(period) && ` (${period.label})`}, escolhido no topo.</>}
        actions={(
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setExportError('')
              downloadCsv(spec).catch((error: Error) => setExportError(error.message))
            }}
            disabled={!result || result.total === 0}
          >
            <Download size={14} /> Exportar CSV
          </button>
        )}
      />
      {exportError && <Callout tone="negative" title="Exportação">{exportError}</Callout>}

      {!catalogQuery.isLoading && !hasSales && !hasAds && (
        <EmptyState
          title="Nenhuma base publicada"
          description="Publique o relatório de Vendas e o de Product Ads do Mercado Livre para consultar."
          action={onNavigate ? <button type="button" className="primary-button" onClick={() => onNavigate('import')}>Importar relatório</button> : undefined}
        />
      )}

      {!fixed && <div className="query-presets" role="list">
        {PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            role="listitem"
            className={presetId === preset.id ? 'query-preset is-active' : 'query-preset'}
            onClick={() => applyPreset(preset.id)}
            disabled={(preset.spec.dataset !== 'vendas' && !hasAds) || (preset.spec.dataset !== 'ads' && !hasSales)}
            title={preset.why}
          >
            <strong>{preset.title}</strong>
            <span>{preset.why}</span>
          </button>
        ))}
      </div>}

      {fixed && (
        <button type="button" className="link-button query-builder-toggle" onClick={() => setBuilderOpen((open) => !open)} aria-expanded={builderOpen}>
          {builderOpen ? 'Recolher ajustes' : 'Ajustar agrupamento, métricas e filtros'}
        </button>
      )}
      {builderOpen && <div className="query-builder cg-panel">
        <div className="query-builder__row">
          <span className="query-builder__label">Base</span>
          <SegmentedControl<Dataset>
            value={spec.dataset}
            onChange={changeDataset}
            options={(['vendas', 'ads', 'vendas_x_ads'] as Dataset[]).map((value) => ({ value, label: DATASET_LABELS[value] }))}
          />
        </div>
        {entry && (
          <>
            <div className="query-builder__row">
              <span className="query-builder__label">Agrupar por</span>
              <div className="chip-row">
                {entry.dimensions.map((dimension) => (
                  <button key={dimension.id} type="button" className={spec.dimensions.includes(dimension.id) ? 'chip is-on' : 'chip'} onClick={() => toggleDimension(dimension.id)}>
                    {dimension.label}
                  </button>
                ))}
                {spec.dimensions.length === 0 && <span className="query-builder__muted">sem agrupamento = só o total</span>}
              </div>
            </div>
            <div className="query-builder__row">
              <span className="query-builder__label">Métricas</span>
              <div className="chip-row">
                {entry.metrics.map((metric) => (
                  <button key={metric.id} type="button" className={spec.metrics.includes(metric.id) ? 'chip is-on' : 'chip'} onClick={() => toggleMetric(metric.id)} title={metric.help ?? undefined}>
                    {metric.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="query-builder__row">
              <span className="query-builder__label">Filtros</span>
              <form className="query-filters" onSubmit={(event) => { event.preventDefault(); applyFilters() }}>
                <label className="query-search">
                  <Search size={14} aria-hidden="true" />
                  <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar SKU, MLB, título ou pedido" maxLength={80} />
                </label>
                <input
                  className="query-ids"
                  aria-label="Lista exata de anúncios ou SKUs"
                  value={listText}
                  onChange={(event) => setListText(event.target.value)}
                  placeholder={spec.dataset === 'vendas' ? 'SKUs ou MLBs exatos, separados por vírgula' : 'MLBs exatos, separados por vírgula'}
                />
                {entry.filters.includes('venda_por_ads') && (
                  <select aria-label="Venda por publicidade" value={spec.filters.venda_por_ads ?? ''} onChange={(event) => update({ filters: { ...spec.filters, venda_por_ads: (event.target.value || null) as Spec['filters']['venda_por_ads'] } })}>
                    <option value="">Venda por publicidade: todas</option>
                    <option value="sim">Só vendas por publicidade</option>
                    <option value="nao">Só vendas sem publicidade</option>
                  </select>
                )}
                <button type="submit" className="secondary-button">Aplicar</button>
              </form>
            </div>
            {entry.filters.includes('status') && (
              <div className="query-builder__row">
                <span className="query-builder__label">Status</span>
                <div className="chip-row">
                  {Object.entries(statusLabels).map(([id, label]) => {
                    const on = spec.filters.status?.includes(id) ?? false
                    return (
                      <button
                        key={id}
                        type="button"
                        className={on ? 'chip is-on' : 'chip'}
                        onClick={() => update({ filters: { ...spec.filters, status: on ? (spec.filters.status ?? []).filter((s) => s !== id) : [...(spec.filters.status ?? []), id] } })}
                      >
                        {label}
                      </button>
                    )
                  })}
                  {!spec.filters.status?.length && <span className="query-builder__muted">todos</span>}
                </div>
              </div>
            )}
          </>
        )}
      </div>}

      {result && result.ads_excluded_periods.length > 0 && (
        <Callout tone="warning" title="Ads fora deste recorte">
          O relatório de Ads de {result.ads_excluded_periods.map((item) => `${formatDate(item.from)} a ${formatDate(item.to)}`).join(', ')} não
          cabe inteiro no período escolhido e o gasto não é repartido por dia, então gasto, ACOS e TACOS ficam vazios.{' '}
          <button
            type="button"
            className="link-button"
            onClick={() => setPeriod({ from: result.ads_excluded_periods[0].from, to: result.ads_excluded_periods[0].to, label: 'Período dos Ads' })}
          >
            Usar {formatDate(result.ads_excluded_periods[0].from)} a {formatDate(result.ads_excluded_periods[0].to)}
          </button>
        </Callout>
      )}
      {alignment && !alignment.aligned && alignment.ads_from && (
        <Callout tone="warning" title="Períodos diferentes">
          Ads cobrem {formatDate(alignment.ads_from)} a {formatDate(alignment.ads_to)} e as vendas, {formatDate(alignment.sales_from)} a {formatDate(alignment.sales_to)}.
          TACOS e resultado após Ads só valem com o mesmo período.{' '}
          <button
            type="button"
            className="link-button"
            onClick={() => setPeriod({ from: alignment.ads_from, to: alignment.ads_to, label: 'Período dos Ads' })}
          >
            Usar o período dos Ads
          </button>
        </Callout>
      )}
      {result?.warnings.filter((warning) => !/^(Ads cobrem|Relatórios de Ads de|Nenhum relatório de Ads)/.test(warning)).map((warning) => (
        <Callout key={warning} tone="warning" title="Atenção">{warning}</Callout>
      ))}
      {resultQuery.isError && <Callout tone="negative" title="Consulta recusada">{(resultQuery.error as Error).message}</Callout>}

      {/* O cartão do gráfico é `section` (e não `div`) para ser uma região com título: a auditoria de telas
          procura o título no cartão mais próximo do gráfico, e um `div` não conta como cartão. */}
      {chartRows.length > 1 && chartMeta && (
        <section className="cg-panel query-chart" aria-label={`${chartMeta.label} por ${result?.dimensions[0]?.label.toLowerCase() ?? 'dimensão'}`}>
          <div className="query-chart__head">
            <h3 className="m-0">{chartMeta.label} por {result?.dimensions[0]?.label.toLowerCase()}</h3>
            <select value={chartMetricId} onChange={(event) => setChartMetric(event.target.value)} aria-label="Métrica do gráfico">
              {result?.metrics.map((metric) => <option key={metric.id} value={metric.id}>{metric.label}</option>)}
            </select>
          </div>
          <Chart label={`${chartMeta.label} por ${result?.dimensions[0]?.label.toLowerCase() ?? 'dimensão'}`}
            style={{ height: 240 }}
            option={{
              grid: { left: 64, right: 16, top: 16, bottom: 32 },
              tooltip: {
                trigger: 'axis',
                valueFormatter: (value: number) => formatValue(String(value), chartMeta.unit),
              },
              xAxis: {
                type: 'category',
                data: chartRows.map((row) => keyLabel(row.keys[spec.dimensions[0]], spec.dimensions[0])),
                axisLine: { lineStyle: { color: C.n300 } },
                axisLabel: { color: C.n500, fontSize: 12 },
              },
              yAxis: {
                type: 'value',
                splitLine: { lineStyle: { color: C.n100 } },
                axisLabel: { color: C.n500, fontSize: 12 },
              },
              series: [{
                type: spec.dimensions[0] === 'mes' ? 'bar' : 'line',
                name: chartMeta.label,
                smooth: 0.25,
                // Valores só para desenhar: o número exibido vem do texto decimal da API.
                data: chartRows.map((row) => (row.values[chartMetricId] == null ? null : Number(row.values[chartMetricId]))),
                itemStyle: { color: C.blue, borderRadius: [4, 4, 0, 0] },
                lineStyle: { width: 2.5 },
                symbolSize: 8,
                barMaxWidth: 36,
                connectNulls: false,
              }],
            }}
          />
        </section>
      )}

      <div className={resultQuery.isPlaceholderData ? 'cg-panel query-table is-stale' : 'cg-panel query-table'} aria-busy={resultQuery.isFetching}>
        {resultQuery.isPlaceholderData && <p className="query-updating">Atualizando para a nova consulta…</p>}
        {resultQuery.isLoading && <Skeleton lines={6} />}
        {result && result.total === 0 && (
          <EmptyState title="Nada neste recorte" description="Nenhuma linha para este período e filtros. Amplie o período no topo ou limpe os filtros." />
        )}
        {result && result.total > 0 && (
          <>
            <div className="query-table__meta">
              <span>{result.total} linha(s) · página {result.page} de {Math.max(1, Math.ceil(result.total / result.page_size))}</span>
              <SourceNote title={`Calculado em ${result.calculated_at}`}>
                {result.lines_used.vendas > 0 && `${result.lines_used.vendas} itens de venda`}
                {result.lines_used.vendas > 0 && result.lines_used.ads > 0 && ' · '}
                {result.lines_used.ads > 0 && `${result.lines_used.ads} linhas de Ads`} · período {periodText({ from: result.period.from, to: result.period.to, label: '' })}
              </SourceNote>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {result.dimensions.map((dimension) => (
                      <th key={dimension.id}>
                        <button type="button" className="th-sort" onClick={() => sortBy(dimension.id)}>
                          {dimension.label}
                          {result.sort.by === dimension.id && (result.sort.dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                        </button>
                      </th>
                    ))}
                    {result.rows.some((row) => row.label) && <th>Título</th>}
                    {result.metrics.map((metric) => (
                      <th key={metric.id} className="num" title={metric.help ?? undefined}>
                        <button type="button" className="th-sort" onClick={() => sortBy(metric.id)}>
                          {metric.label}
                          {result.sort.by === metric.id && (result.sort.dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, index) => (
                    <tr key={`${Object.values(row.keys).join('|')}-${index}`}>
                      {result.dimensions.map((dimension) => (
                        <td key={dimension.id}>{keyLabel(row.keys[dimension.id], dimension.id)}</td>
                      ))}
                      {result.rows.some((item) => item.label) && <td className="query-title" title={row.label ?? undefined}>{row.label ?? '—'}</td>}
                      {result.metrics.map((metric) => {
                        const coverage = row.coverage[metric.id]
                        return (
                          <td key={metric.id} className="num">
                            {formatValue(row.values[metric.id], metric.unit)}
                            {coverage?.status === 'partial' && (
                              <span className="query-partial" title={`Valor conhecido em ${coverage.known_lines} de ${coverage.lines} linhas`}> parcial</span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={Math.max(1, result.dimensions.length) + (result.rows.some((row) => row.label) ? 1 : 0)}>
                      <strong>Total do recorte</strong>
                    </td>
                    {result.metrics.map((metric) => (
                      <td key={metric.id} className="num">
                        <strong>{formatValue(result.totals[metric.id], metric.unit)}</strong>
                        {result.totals_coverage[metric.id]?.status === 'partial' && <StatusPill tone="warning">parcial</StatusPill>}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="query-pager">
              <button type="button" className="secondary-button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</button>
              <button type="button" className="secondary-button" disabled={!result.has_more} onClick={() => setPage((p) => p + 1)}>Próxima</button>
            </div>
          </>
        )}
      </div>
      <p className="query-footnote">
        Razões (ticket, ACOS, TACOS, CTR) são calculadas sobre as somas do grupo, nunca pela média de percentuais.
        Receita atribuída a Ads é a atribuição do Mercado Ads (inclui vendas de outros anúncios depois do clique) e não prova que a venda não aconteceria sem o anúncio.
        Resultado após Ads não desconta o custo do produto.
      </p>
    </div>
  )
}
