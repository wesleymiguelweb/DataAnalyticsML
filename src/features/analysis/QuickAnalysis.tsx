import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Play, RefreshCw } from 'lucide-react'
import { api } from '../../lib/api'
import { formatDate, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { Callout, Skeleton, StatusPill } from '../../design-system/primitives'
import { quickAnalysisSchema, quickOptionsSchema, type QuickAnalysis } from './schema'
import { VisualCard } from './VisualCard'

type FormState = {
  dimension: string
  metricId: string
  dateFrom: string
  dateTo: string
  topN: number
}

const DIMENSION_FALLBACK = [
  { id: 'account', label: 'Visão Geral' },
  { id: 'sku', label: 'SKU' },
  { id: 'campaign', label: 'Campanha' },
  { id: 'ad', label: 'Anúncio' },
]

function formatQuick(unit: string, value: string | null, currency: string): string {
  if (value == null) return 'Indisponível'
  if (unit === 'currency') return formatMoney(value, currency)
  if (unit === 'percent') return formatPercent(value)
  if (unit === 'multiple') return formatMultiple(value)
  return formatInteger(Number(value))
}

function signedPercent(value: string | null): string {
  if (value == null) return '—'
  return formatPercent(value, { signed: true })
}

export function QuickAnalysis() {
  const [form, setForm] = useState<FormState>({
    dimension: 'sku',
    metricId: 'net_sales',
    dateFrom: '',
    dateTo: '',
    topN: 10,
  })
  const [result, setResult] = useState<QuickAnalysis | null>(null)

  const optionsQuery = useQuery({
    queryKey: ['quick-analysis-options'],
    queryFn: async () => quickOptionsSchema.parse(await api<unknown>('/api/v1/analytics/quick/options')),
  })

  const options = optionsQuery.data
  const dimensions = options?.dimensions.length ? options.dimensions : DIMENSION_FALLBACK
  const metrics = useMemo(() => options?.metrics ?? [], [options])
  const metricId = metrics.some((metric) => metric.metric_id === form.metricId)
    ? form.metricId
    : metrics[0]?.metric_id ?? form.metricId
  const metric = metrics.find((item) => item.metric_id === metricId)

  const mutation = useMutation({
    mutationFn: async (input: FormState) => {
      const response = await api<unknown>('/api/v1/analytics/quick', {
        method: 'POST',
        body: JSON.stringify({
          dimension: input.dimension,
          metric_id: input.metricId,
          top_n: input.topN,
          ...(input.dateFrom ? { date_from: input.dateFrom } : {}),
          ...(input.dateTo ? { date_to: input.dateTo } : {}),
        }),
      })
      return quickAnalysisSchema.parse(response)
    },
    onSuccess: (payload) => setResult(payload),
  })

  const currency = result?.currency_code ?? 'BRL'
  const summary = result?.summary
  const unit = summary?.unit ?? metric?.unit ?? 'ratio'

  return (
    <section className="an-panel flex flex-col gap-2.5" aria-label="Análise rápida 80/20">
      <div className="an-panel__head">
        <div>
          <h2>Análise rápida 80/20</h2>
          <span>dimensão × métrica allowlisted · sem SQL livre</span>
        </div>
        {result && (
          <StatusPill tone={result.status === 'ok' ? 'positive' : result.status === 'partial' ? 'warning' : 'neutral'}>
            {result.status}
          </StatusPill>
        )}
      </div>

      {optionsQuery.isLoading && <Skeleton lines={2} />}
      {optionsQuery.isError && (
        <Callout tone="negative" title="Não foi possível carregar as opções">
          {optionsQuery.error instanceof Error ? optionsQuery.error.message : 'Falha desconhecida.'}
        </Callout>
      )}

      <div className="an-controls">
        <label>
          <span>Dimensão</span>
          <select
            value={form.dimension}
            onChange={(event) => setForm((current) => ({ ...current, dimension: event.target.value }))}
          >
            {dimensions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label>
          <span>Métrica</span>
          <select
            value={metricId}
            onChange={(event) => setForm((current) => ({ ...current, metricId: event.target.value }))}
          >
            {metrics.map((item) => (
              <option key={item.metric_id} value={item.metric_id}>
                {item.label} ({item.kind === 'additive' ? 'soma' : 'razão'})
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>De</span>
          <input type="date" value={form.dateFrom} onChange={(event) => setForm((current) => ({ ...current, dateFrom: event.target.value }))} />
        </label>
        <label>
          <span>Até</span>
          <input type="date" value={form.dateTo} onChange={(event) => setForm((current) => ({ ...current, dateTo: event.target.value }))} />
        </label>
        <label>
          <span>Top N</span>
          <input
            type="number"
            min={1}
            max={50}
            value={form.topN}
            onChange={(event) => setForm((current) => ({ ...current, topN: Number(event.target.value) || 10 }))}
          />
        </label>
        <button
          type="button"
          className="primary-button"
          disabled={!metricId || mutation.isPending}
          onClick={() => mutation.mutate({ ...form, metricId })}
        >
          {mutation.isPending ? <RefreshCw size={14} /> : <Play size={14} />} Ranquear
        </button>
      </div>

      {mutation.isError && (
        <Callout tone="negative" title="A análise rápida falhou">
          {mutation.error instanceof Error ? mutation.error.message : 'Falha desconhecida.'}
        </Callout>
      )}

      {result && summary && (
        <>
          <p className="m-0 text-xs leading-relaxed text-text">
            {summary.metric_kind === 'additive' ? (
              <>
                {summary.entity_count} entidade(s) por {summary.dimension}. Top {summary.rows_shown} concentram{' '}
                <strong>{formatPercent(summary.top_n_share_percent)}</strong> do total positivo;{' '}
                <strong>{summary.entities_for_80_percent ?? '—'}</strong> entidade(s) respondem por 80%.
              </>
            ) : (
              <>
                {summary.entity_count} entidade(s) com {summary.metric_label}. Total do recorte:{' '}
                <strong>{formatQuick(summary.unit, summary.total, currency)}</strong> — razão entre somas, não média das razões.
              </>
            )}
          </p>

          <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2">
            <div className="flex flex-col gap-0.5 rounded-md border border-line bg-surface-subtle px-3 py-2.5">
              <span className="text-xs font-bold tracking-wide text-faint uppercase">Total do recorte</span>
              <strong className="text-lg font-bold tabular-nums text-text">{formatQuick(summary.unit, summary.total, currency)}</strong>
              <small className="text-xs leading-normal text-muted">{result.period.from && result.period.to ? `${formatDate(result.period.from)} a ${formatDate(result.period.to)}` : 'Período não declarado'}</small>
            </div>
            <div className="flex flex-col gap-0.5 rounded-md border border-line bg-surface-subtle px-3 py-2.5">
              <span className="text-xs font-bold tracking-wide text-faint uppercase">Período anterior</span>
              <strong className="text-lg font-bold tabular-nums text-text">
                {result.comparison.status === 'ok'
                  ? formatQuick(summary.unit, result.comparison.value, currency)
                  : 'Indisponível'}
              </strong>
              <small className="text-xs leading-normal text-muted">
                {result.comparison.status === 'ok'
                  ? `${signedPercent(result.comparison.delta_percent)} vs. ${formatDate(result.comparison.period.from)} a ${formatDate(result.comparison.period.to)}`
                  : result.comparison.reason ?? 'Sem base comparável'}
              </small>
            </div>
            <div className="flex flex-col gap-0.5 rounded-md border border-line bg-surface-subtle px-3 py-2.5">
              <span className="text-xs font-bold tracking-wide text-faint uppercase">Acumulado no ano</span>
              <strong className="text-lg font-bold tabular-nums text-text">
                {result.year_to_date.status === 'unavailable'
                  ? 'Indisponível'
                  : formatQuick(summary.unit, result.year_to_date.value, currency)}
              </strong>
              <small className="text-xs leading-normal text-muted">
                {result.year_to_date.status === 'unavailable'
                  ? result.year_to_date.reason ?? 'Sem base'
                  : `${result.year_to_date.periods_covered} período(s) coberto(s)${result.year_to_date.status === 'partial_year' ? ' · leitura parcial' : ''}`}
              </small>
            </div>
            <div className="flex flex-col gap-0.5 rounded-md border border-line bg-surface-subtle px-3 py-2.5">
              <span className="text-xs font-bold tracking-wide text-faint uppercase">Cauda além do top {summary.rows_shown}</span>
              <strong className="text-lg font-bold tabular-nums text-text">
                {summary.metric_kind === 'additive'
                  ? formatQuick(summary.unit, summary.other_value, currency)
                  : 'Não aplicável'}
              </strong>
              <small className="text-xs leading-normal text-muted">{summary.metric_kind === 'additive' ? `${summary.other_count} entidade(s)` : 'Métrica de razão'}</small>
            </div>
          </div>

          {result.visual && <VisualCard visual={result.visual} currency={currency} />}

          <div className="an-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th><th>{summary.dimension}</th><th>{summary.metric_label}</th>
                  <th>Participação</th><th>Acumulado</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={`${String(row.entity_id)}-${String(row.rank)}`}>
                    <td>{String(row.rank)}</td>
                    <td>{String(row.entity_id)}</td>
                    <td>{formatQuick(unit, typeof row.value === 'string' ? row.value : null, currency)}</td>
                    <td>{typeof row.share_percent === 'string' ? formatPercent(row.share_percent) : '—'}</td>
                    <td>{typeof row.cumulative_percent === 'string' ? formatPercent(row.cumulative_percent) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {result.warnings.length > 0 && (
            <ul className="an-warnings">
              {result.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
