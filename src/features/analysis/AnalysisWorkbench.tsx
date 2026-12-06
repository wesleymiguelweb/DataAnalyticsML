import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Play, RefreshCw } from 'lucide-react'
import { api } from '../../lib/api'
import {
  formatDate,
  formatDateTime,
  formatInteger,
  formatMoney,
  formatMultiple,
  formatPercent,
} from '../../lib/format'
import { Callout, MetricCard, SectionHeading, Skeleton, StatusPill } from '../../design-system/primitives'
import {
  analysisRunSchema,
  templatesSchema,
  type AnalysisRun,
  type AnalysisType,
  type AnalysisTemplate,
} from './schema'
import './AnalysisWorkbench.css'

const TYPES: Array<{ id: AnalysisType; label: string; hint: string }> = [
  { id: 'descriptive', label: 'Descrever', hint: 'O que aconteceu no recorte' },
  { id: 'exploratory', label: 'Explorar', hint: 'Padrões e segmentos; sem causalidade' },
  { id: 'diagnostic', label: 'Diagnosticar', hint: 'Fatores observacionais da diferença' },
  { id: 'predictive', label: 'Prever', hint: 'Exige histórico validado' },
]

const PREFERRED_TEMPLATE: Record<AnalysisType, string> = {
  descriptive: 'seller_economics_overview',
  exploratory: 'sku_margin_turnover_exploration',
  diagnostic: 'profit_change_diagnosis',
  predictive: 'sku_demand_forecast',
}

const GRAINS = [
  { id: 'account', label: 'Conta' },
  { id: 'sku', label: 'SKU' },
  { id: 'campaign', label: 'Campanha' },
  { id: 'ad', label: 'Anúncio' },
] as const

function formatMetricValue(unit: string, value: string | null, currency: string): string {
  if (value == null) return 'Indisponível'
  if (unit === 'currency') return formatMoney(value, currency)
  if (unit === 'percent') return formatPercent(value)
  if (unit === 'multiple') return formatMultiple(value)
  if (unit === 'count') return formatInteger(Number(value))
  return value
}

const planningUnit = (metricId: string): string => {
  if (['contribution_margin_after_ads', 'acos', 'tacos', 'ctr', 'ads_revenue_share_percent'].includes(metricId)) return 'percent'
  if (['net_sales', 'contribution_after_ads', 'contribution_before_ads', 'ads_spend', 'attributed_ads_revenue'].includes(metricId)) return 'currency'
  return 'ratio'
}

function ContextLine({ run }: { run: AnalysisRun }) {
  const period = run.period.from && run.period.to
    ? `${formatDate(run.period.from)} a ${formatDate(run.period.to)}`
    : 'Período não declarado'
  return (
    <section className="an-context" aria-label="Metadados da execução">
      <div><span>Período</span><strong>{period}</strong></div>
      <div><span>Moeda</span><strong>{run.currency_code ?? 'Não declarada'}</strong></div>
      <div><span>Grão</span><strong>{run.grain}</strong></div>
      <div><span>Cobertura</span><strong>{run.coverage.records_analyzed} de {run.coverage.records_available} registros</strong></div>
      <div><span>Dados até</span><strong>{formatDateTime(run.data_as_of)}</strong></div>
      <div><span>Calculado em</span><strong>{formatDateTime(run.calculated_at)}</strong></div>
      <div><span>Fingerprint</span><strong title={run.query_fingerprint}>{run.query_fingerprint.slice(0, 12)}…</strong></div>
      <div><span>Catálogos</span><strong>métricas {run.metric_catalog_version} · análises {run.analysis_catalog_version}</strong></div>
      <div><span>Persistência</span><strong>SQLite local · execução recuperável por ID</strong></div>
    </section>
  )
}

export function AnalysisWorkbench() {
  const [analysisType, setAnalysisType] = useState<AnalysisType>('descriptive')
  const [templateId, setTemplateId] = useState('')
  const [grain, setGrain] = useState<(typeof GRAINS)[number]['id']>('sku')
  const [sku, setSku] = useState('')
  const [run, setRun] = useState<AnalysisRun | null>(null)

  const templatesQuery = useQuery({
    queryKey: ['analysis-templates'],
    queryFn: async () => {
      const response = await api<unknown>('/api/v1/analytics/templates')
      return templatesSchema.parse(response).items
    },
  })

  const templates = useMemo(
    () => (templatesQuery.data ?? []).filter((item) => item.analysis_type === analysisType),
    [analysisType, templatesQuery.data],
  )

  const currentTemplate = templateId || (
    templates.some((item) => item.template_id === PREFERRED_TEMPLATE[analysisType])
      ? PREFERRED_TEMPLATE[analysisType]
      : templates[0]?.template_id || ''
  )

  const mutation = useMutation({
    mutationFn: async () => {
      const response = await api<unknown>('/api/v1/analytics/run', {
        method: 'POST',
        body: JSON.stringify({
          template_id: currentTemplate,
          grain,
          ...(sku.trim() ? { sku: sku.trim() } : {}),
        }),
      })
      return analysisRunSchema.parse(response)
    },
    onSuccess: (payload) => setRun(payload),
  })

  const currency = run?.currency_code ?? 'BRL'
  const columns = run?.rows.length ? Object.keys(run.rows[0]) : []
  const interpretation = run?.result?.interpretation ?? run?.result?.reason ?? null

  return (
    <div className="content an-view">
      <SectionHeading
        eyebrow="Workbench de análises"
        title="Descrever, explorar, diagnosticar e prever"
        description="Os quatro modos consomem os mesmos fatos e o mesmo catálogo semântico. Cada execução registra fingerprint, período, moeda, grão, cobertura e versões."
      />

      <section className="an-controls" aria-label="Controles da análise">
        <div className="an-tabs" role="group" aria-label="Tipo de análise">
          {TYPES.map((type) => (
            <button
              key={type.id}
              type="button"
              className={analysisType === type.id ? 'is-active' : ''}
              title={type.hint}
              onClick={() => { setAnalysisType(type.id); setTemplateId(''); setRun(null) }}
            >
              {type.label}
            </button>
          ))}
        </div>
        <label>
          <span>Template</span>
          <select value={currentTemplate} onChange={(event) => setTemplateId(event.target.value)}>
            {templates.map((item: AnalysisTemplate) => (
              <option key={item.template_id} value={item.template_id}>{item.label_pt}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Grão</span>
          <select value={grain} onChange={(event) => setGrain(event.target.value as (typeof GRAINS)[number]['id'])}>
            {GRAINS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label>
          <span>SKU (opcional)</span>
          <input value={sku} onChange={(event) => setSku(event.target.value)} placeholder="Todos os SKUs" />
        </label>
        <button
          type="button"
          className="primary-button"
          disabled={!currentTemplate || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? <RefreshCw size={14} /> : <Play size={14} />} Executar
        </button>
      </section>

      {templatesQuery.isLoading && <Skeleton lines={3} />}
      {templatesQuery.isError && (
        <Callout tone="negative" title="Não foi possível carregar os templates">
          {templatesQuery.error instanceof Error ? templatesQuery.error.message : 'Falha desconhecida.'}
        </Callout>
      )}
      {mutation.isError && (
        <Callout tone="negative" title="A execução falhou">
          {mutation.error instanceof Error ? mutation.error.message : 'Falha desconhecida.'}
        </Callout>
      )}

      {run && (
        <>
          <ContextLine run={run} />
          <section className="an-kpis" aria-label="Métricas da execução">
            {run.metrics.map((metric) => (
              <MetricCard
                key={metric.metric_id}
                label={metric.metric_id.replaceAll('_', ' ')}
                value={formatMetricValue(metric.unit, metric.value, currency)}
                tone={metric.value == null ? 'neutral' : 'positive'}
                hint={`${metric.unit} · ${metric.status} · fórmula v${metric.formula_version}`}
              />
            ))}
          </section>

          {run.planning && (run.planning.targets.length > 0 || run.planning.guardrails.length > 0) && (
            <section className="an-panel an-planning">
              <div className="an-panel__head"><h2>Metas e guardrails aplicados</h2><span>planejamento persistido</span></div>
              <div className="an-planning__grid">
                {run.planning.targets.map((target) => (
                  <div key={target.target_id ?? target.metric_id}>
                    <span>Meta · {target.metric_id.replaceAll('_', ' ')}</span>
                    <strong>{formatPercent(target.attainment_percent)}</strong>
                    <small>alvo {formatMetricValue(planningUnit(target.metric_id), target.target_value, currency)} · {target.status}</small>
                  </div>
                ))}
                {run.planning.guardrails.map((rule) => (
                  <div key={rule.guardrail_id ?? rule.metric_id}>
                    <span>Guardrail · {rule.metric_id.replaceAll('_', ' ')}</span>
                    <strong>{rule.status === 'violated' ? 'Violado' : rule.status === 'within' ? 'Dentro' : 'Indisponível'}</strong>
                    <small>observado {formatMetricValue(planningUnit(rule.metric_id), rule.observed_value, currency)} · mín. {formatMetricValue(planningUnit(rule.metric_id), rule.min_value, currency)}</small>
                  </div>
                ))}
              </div>
              {run.planning.manual_entries_applied.length > 0 && (
                <p className="an-interpretation">Entradas manuais aprovadas aplicadas: {run.planning.manual_entries_applied.join(', ')}</p>
              )}
            </section>
          )}

          <section className="an-panel">
            <div className="an-panel__head">
              <h2>{run.label_pt}</h2>
              <StatusPill tone={run.status === 'ok' ? 'positive' : run.status === 'partial' ? 'warning' : 'neutral'}>
                {run.status}
              </StatusPill>
            </div>
            {interpretation && <p className="an-interpretation">{String(interpretation)}</p>}
            {run.warnings.length > 0 && (
              <ul className="an-warnings">
                {run.warnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            )}
          </section>

          <section className="an-panel">
            <div className="an-panel__head"><h2>Dados por {run.grain}</h2><span>{run.rows.length} linha(s)</span></div>
            {run.rows.length === 0 ? (
              <p className="an-empty">Nenhum registro no recorte selecionado.</p>
            ) : (
              <div className="an-table-wrap">
                <table>
                  <thead>
                    <tr>{columns.map((column) => <th key={column}>{column.replaceAll('_', ' ')}</th>)}</tr>
                  </thead>
                  <tbody>
                    {run.rows.map((row, index) => (
                      <tr key={`${String(row.entity_id ?? '')}-${index}`}>
                        {columns.map((column) => <td key={column}>{String(row[column] ?? '—')}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
