import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { BarChart3, Play, RefreshCw, Search, Stethoscope, TrendingUp } from 'lucide-react'
import { pathOf } from '../../app/navigation'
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
  analysisTypeSchema,
  templatesSchema,
  type AnalysisRun,
  type AnalysisTemplate,
  type AnalysisType,
  type RoutineQuestion,
} from './schema'
import { VisualsPanel } from './VisualCard'
import { QuickAnalysis } from './QuickAnalysis'
import { DataFrameEdaPanel } from './DataFrameEdaPanel'
import { StatsCompareCard } from './StatsCompareCard'
import { z } from 'zod'
import {
  PLAYBOOK_PRESETS,
  ROLE_LABELS,
  copilotRoleSchema,
  playbookObjective,
  playbooksResponseSchema,
} from '../skills/copilot'
import './AnalysisWorkbench.css'

const batchesSchema = z.object({
  items: z.array(z.object({
    dataset_type: z.string(),
    status: z.string(),
    rows_valid: z.number().optional(),
  }).passthrough()),
  total: z.number().optional(),
}).passthrough()

/**
 * Confiança da base antes de analisar: lotes ativos publicados (a mesma leitura de Dados ›
 * Acesso, backup e lotes). Sem lote ativo, as análises sobre fatos importados não têm sobre o que rodar
 * — a faixa diz isso em vez de deixar a execução nascer vazia em silêncio.
 */
function BaseCoverageStrip() {
  const batches = useQuery({
    queryKey: ['analysis-base-batches'],
    queryFn: async () => batchesSchema.parse(await api<unknown>('/api/v1/datasets/batches?page_size=100')),
  })
  const active = (batches.data?.items ?? []).filter((item) => item.status === 'active')
  const validRows = active.reduce((sum, item) => sum + (item.rows_valid ?? 0), 0)
  const datasets = [...new Set(active.map((item) => item.dataset_type))]
  const qualityPreset = PLAYBOOK_PRESETS.data_quality

  return (
    <section aria-label="Confiança da base" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3">
      <div className="min-w-0">
        <span className="text-xs font-bold tracking-wide text-faint uppercase">Confiança da base</span>
        {batches.isLoading && <p className="m-0 mt-1 text-sm text-muted">Lendo os lotes publicados…</p>}
        {batches.isError && (
          <p className="m-0 mt-1 text-sm text-negative">
            Não foi possível ler os lotes publicados.{' '}
            <button type="button" className="link-button" onClick={() => void batches.refetch()}>Tentar de novo</button>
          </p>
        )}
        {batches.data && active.length === 0 && (
          <p className="m-0 mt-1 text-sm text-muted">
            Nenhum lote ativo publicado: importe as planilhas para as análises terem base.{' '}
            <Link to={pathOf('import')} className="font-semibold text-info underline-offset-2 hover:underline">
              Importar planilhas
            </Link>
          </p>
        )}
        {batches.data && active.length > 0 && (
          <p className="m-0 mt-1 text-sm text-text">
            <strong>{formatInteger(active.length)} lote{active.length === 1 ? '' : 's'} ativo{active.length === 1 ? '' : 's'}</strong>
            {' '}· {formatInteger(validRows)} linhas válidas · {datasets.join(', ')}
          </p>
        )}
      </div>
      <Link
        to={`${pathOf('skills')}?role=${qualityPreset.role}&question=${encodeURIComponent(qualityPreset.question)}`}
        className="text-sm font-semibold text-info underline-offset-2 hover:underline"
      >
        Ver qualidade e lacunas no copiloto →
      </Link>
    </section>
  )
}

/**
 * Playbooks do copiloto sobre os fatos importados, agrupados por tipo de análise. Diferente dos
 * templates acima (que rodam sobre as análises cadastradas), os playbooks respondem com evidências
 * das ferramentas determinísticas — o atalho abre a Estratégias já com papel e pergunta preenchidos.
 */
function CopilotPlaybooks() {
  const playbooks = useQuery({
    queryKey: ['intelligence-skills'],
    queryFn: async () => playbooksResponseSchema.parse(await api<unknown>('/api/v1/intelligence/skills')),
  })
  if (playbooks.isLoading) return <Skeleton lines={3} />
  if (playbooks.isError || !playbooks.data?.skills.length) {
    return (
      <p className="text-sm text-muted">
        Playbooks do copiloto indisponíveis no momento.{' '}
        <button type="button" className="link-button" onClick={() => void playbooks.refetch()}>Tentar de novo</button>
      </p>
    )
  }
  return (
    <section aria-label="Playbooks do copiloto" className="flex flex-col gap-2">
      <div>
        <h3 className="m-0 text-base font-bold text-ink">Playbooks do copiloto</h3>
        <p className="m-0 mt-0.5 text-sm text-muted">
          Sobre os fatos importados, com evidências — um por tipo de análise, mais a qualidade da base.
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {playbooks.data.skills.map((playbook) => {
          const preset = PLAYBOOK_PRESETS[playbook.skill_id]
          const parsedRole = copilotRoleSchema.safeParse(playbook.roles[0])
          const role = preset?.role ?? (parsedRole.success ? parsedRole.data : 'analista')
          const question = preset?.question ?? playbook.name
          return (
            <article key={playbook.skill_id} className="rounded-lg border border-line bg-surface p-3">
              <span className="text-xs font-bold tracking-wide text-faint uppercase">
                {preset?.typeLabel ?? ROLE_LABELS[role]}
              </span>
              <h4 className="m-0 mt-0.5 text-sm font-bold text-ink">{playbook.name}</h4>
              <p className="m-0 mt-1 line-clamp-3 text-xs leading-relaxed text-muted">
                {playbookObjective(playbook.instructions)}
              </p>
              <Link
                to={`${pathOf('skills')}?role=${role}&question=${encodeURIComponent(question)}`}
                className="mt-2 inline-block text-xs font-semibold text-info underline-offset-2 hover:underline"
              >
                Abrir no copiloto →
              </Link>
            </article>
          )
        })}
      </div>
    </section>
  )
}

const TYPES: Array<{
  id: AnalysisType
  label: string
  hint: string
  icon: typeof BarChart3
  /** Tela dedicada que já processa os dados importados neste modo (os templates rodam sobre as análises cadastradas). */
  dedicated: { view: string; label: string }
}> = [
  { id: 'descriptive', label: 'Descritiva', hint: 'O que aconteceu no recorte: totais, rankings e evolução.', icon: BarChart3, dedicated: { view: 'overview', label: 'Painel da loja' } },
  { id: 'exploratory', label: 'Exploratória', hint: 'Padrões e segmentos; hipótese, nunca causalidade.', icon: Search, dedicated: { view: 'cockpit', label: 'Funil de Ads' } },
  { id: 'diagnostic', label: 'Diagnóstica', hint: 'Quais fatores explicam a diferença entre períodos.', icon: Stethoscope, dedicated: { view: 'ads-diagnosis', label: 'Diagnóstico de campanhas' } },
  { id: 'predictive', label: 'Preditiva', hint: 'Projeção com histórico validado; sem base, diz que falta.', icon: TrendingUp, dedicated: { view: 'projection', label: 'Projeção e meta' } },
]

const PREFERRED_TEMPLATE: Record<AnalysisType, string> = {
  descriptive: 'seller_economics_overview',
  exploratory: 'sku_margin_turnover_exploration',
  diagnostic: 'profit_change_diagnosis',
  predictive: 'sku_demand_forecast',
}

const GRAINS = [
  { id: 'account', label: 'Visão Geral' },
  { id: 'sku', label: 'SKU' },
  { id: 'campaign', label: 'Campanha' },
  { id: 'ad', label: 'Anúncio' },
] as const

type Grain = (typeof GRAINS)[number]['id']
type RunInput = { templateId: string; grain: Grain; sku?: string }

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

export function AnalysisWorkbench({ initialType = 'descriptive' }: { initialType?: AnalysisType }) {
  const [analysisType, setAnalysisType] = useState<AnalysisType>(initialType)
  const [templateId, setTemplateId] = useState('')
  const [grain, setGrain] = useState<(typeof GRAINS)[number]['id']>('sku')
  const [sku, setSku] = useState('')
  const [run, setRun] = useState<AnalysisRun | null>(null)

  const templatesQuery = useQuery({
    queryKey: ['analysis-templates'],
    queryFn: async () => {
      const response = await api<unknown>('/api/v1/analytics/templates')
      return templatesSchema.parse(response)
    },
  })

  const allTemplates = useMemo(() => templatesQuery.data?.items ?? [], [templatesQuery.data])
  const routineQuestions = templatesQuery.data?.routine_questions ?? []
  const templates = useMemo(
    () => allTemplates.filter((item) => item.analysis_type === analysisType),
    [analysisType, allTemplates],
  )

  const currentTemplate = templateId || (
    templates.some((item) => item.template_id === PREFERRED_TEMPLATE[analysisType])
      ? PREFERRED_TEMPLATE[analysisType]
      : templates[0]?.template_id || ''
  )

  const mutation = useMutation({
    mutationFn: async (input: RunInput) => {
      const response = await api<unknown>('/api/v1/analytics/run', {
        method: 'POST',
        body: JSON.stringify({
          template_id: input.templateId,
          grain: input.grain,
          ...(input.sku ? { sku: input.sku } : {}),
        }),
      })
      return analysisRunSchema.parse(response)
    },
    onSuccess: (payload, input) => {
      setRun(payload)
      const parsedType = analysisTypeSchema.safeParse(payload.analysis_type)
      if (parsedType.success) setAnalysisType(parsedType.data)
      setTemplateId(input.templateId)
      setGrain(input.grain)
    },
  })

  const runRoutineQuestion = (question: RoutineQuestion) => {
    const template = allTemplates.find((item) => item.template_id === question.template_id)
    const parsedType = analysisTypeSchema.safeParse(template?.analysis_type)
    if (parsedType.success) setAnalysisType(parsedType.data)
    setTemplateId(question.template_id)
    setGrain(question.grain)
    setSku('')
    mutation.mutate({ templateId: question.template_id, grain: question.grain })
  }

  const currency = run?.currency_code ?? 'BRL'
  const columns = run?.rows.length ? Object.keys(run.rows[0]) : []
  const interpretation = run?.result?.interpretation ?? run?.result?.reason ?? null

  return (
    <div className="content an-view">
      <SectionHeading
        eyebrow="Análises"
        title="Responda perguntas sobre sua operação"
        description="Escolha um modo e um modelo, ou use a análise rápida abaixo. Tudo usa os mesmos dados importados e os mesmos cálculos do sistema; nada é inventado no navegador."
      />

      <BaseCoverageStrip />

      <DataFrameEdaPanel />

      {routineQuestions.length > 0 && (
        <section className="flex flex-wrap items-center gap-1.5" aria-label="Perguntas de rotina">
          <span className="text-xs font-bold tracking-wide text-faint uppercase">Responder em 1 clique</span>
          {routineQuestions.map((question) => (
            <button
              key={question.question_id}
              type="button"
              className="cursor-pointer rounded-full border border-line bg-surface-subtle px-2.5 py-1.5 text-xs font-semibold text-muted hover:border-brand hover:bg-brand-soft hover:text-brand-ink disabled:cursor-not-allowed disabled:opacity-60"
              title={question.hint}
              disabled={mutation.isPending}
              onClick={() => runRoutineQuestion(question)}
            >
              {question.label}
            </button>
          ))}
        </section>
      )}

      <QuickAnalysis />

      <StatsCompareCard />

      <section className="an-controls" aria-label="Controles da análise">
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label="Tipo de análise">
          {TYPES.map((type) => {
            const Icon = type.icon
            const active = analysisType === type.id
            const count = allTemplates.filter((item) => item.analysis_type === type.id).length
            return (
              <div
                key={type.id}
                className={
                  'rounded-lg border p-3 transition-colors ' +
                  (active
                    ? 'border-brand bg-brand-soft text-ink shadow-sm'
                    : 'border-line bg-surface text-muted hover:border-line-strong')
                }
              >
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setAnalysisType(type.id); setTemplateId(''); setRun(null) }}
                  className="block w-full cursor-pointer text-left"
                >
                  <span className={`flex items-center gap-2 text-sm font-bold ${active ? 'text-ink' : 'text-text'}`}>
                    <Icon size={17} aria-hidden="true" className={active ? 'text-brand-strong' : 'text-faint'} />
                    Análise {type.label.toLowerCase()}
                  </span>
                  <span className="mt-1 block text-xs leading-normal">{type.hint}</span>
                  <span className="mt-2 block text-xs font-semibold">
                    {count > 0 ? `${count} modelo${count === 1 ? '' : 's'} pronto${count === 1 ? '' : 's'}` : 'carregando modelos…'}
                  </span>
                </button>
                <Link
                  to={pathOf(type.dedicated.view)}
                  className="mt-2 inline-block text-xs font-semibold text-info underline-offset-2 hover:underline"
                >
                  Ver em {type.dedicated.label} →
                </Link>
              </div>
            )
          })}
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
          onClick={() => mutation.mutate({
            templateId: currentTemplate,
            grain,
            ...(sku.trim() ? { sku: sku.trim() } : {}),
          })}
        >
          {mutation.isPending ? <RefreshCw size={14} /> : <Play size={14} />} Executar
        </button>
      </section>

      <CopilotPlaybooks />

      {templatesQuery.isLoading && <Skeleton lines={3} />}
      {templatesQuery.isError && (
        <Callout tone="negative" alert title="Não foi possível carregar os templates">
          {templatesQuery.error instanceof Error ? templatesQuery.error.message : 'Falha desconhecida.'}
        </Callout>
      )}
      {mutation.isError && (
        <Callout tone="negative" alert title="A execução falhou">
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

          <VisualsPanel visuals={run.visuals} currency={currency} />

          {run.profile.metrics.length > 0 && (
            <section className="an-panel">
              <div className="an-panel__head">
                <h2>Perfil do recorte</h2>
                <span>{run.profile.entity_count} entidade(s) por {run.profile.entity_grain}</span>
              </div>
              <div className="an-table-wrap">
                <table className="tabular-nums">
                  <thead>
                    <tr>
                      <th>Métrica</th><th className="num">n</th><th className="num">Ausentes</th><th className="num">Mín.</th><th className="num">Mediana</th><th className="num">P90</th><th className="num">Máx.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {run.profile.metrics.map((metric) => (
                      <tr key={metric.metric_id}>
                        <td>{metric.metric_id.replaceAll('_', ' ')}</td>
                        <td className="num">{formatInteger(metric.count)}</td>
                        <td className="num">{formatInteger(metric.missing)}</td>
                        <td className="num">{formatMetricValue(metric.unit, metric.min, currency)}</td>
                        <td className="num">{formatMetricValue(metric.unit, metric.median, currency)}</td>
                        <td className="num">{formatMetricValue(metric.unit, metric.p90, currency)}</td>
                        <td className="num">{formatMetricValue(metric.unit, metric.max, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="an-interpretation">
                Mediana e P90 descrevem a distribuição entre entidades; não substituem a soma do recorte
                nem provam causa. Ausente não vira zero.
              </p>
            </section>
          )}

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
                <table className="tabular-nums">
                  <thead>
                    <tr>
                      {columns.map((column) => {
                        const isNumeric = run.rows.some((r) => typeof r[column] === 'number' || (typeof r[column] === 'string' && /^-?\d+(\.\d+)?$/.test(String(r[column]).trim())))
                        return <th key={column} className={isNumeric ? 'num' : undefined}>{column.replaceAll('_', ' ')}</th>
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {run.rows.map((row, index) => (
                      <tr key={`${String(row.entity_id ?? '')}-${index}`}>
                        {columns.map((column) => {
                          const raw = row[column]
                          const isNumeric = typeof raw === 'number' || (typeof raw === 'string' && /^-?\d+(\.\d+)?$/.test(raw.trim()))
                          return (
                            <td key={column} className={isNumeric ? 'num' : undefined}>
                              {raw == null ? '—' : String(raw)}
                            </td>
                          )
                        })}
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
