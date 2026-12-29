import { useState } from 'react'
import { Chart } from '../../design-system/Chart'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EmptyState, SourceNote, StatusPill } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { formatDate, formatDateTime, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { GoalBudgetPanel } from './GoalBudgetPanel'
import { NextCyclePanel } from './NextCyclePanel'
import { parseMoneyInput } from './budgetStatus'

import { C, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
type Method = 'dia_da_semana' | 'ritmo_do_mes' | 'mes_anterior'
type Week = { from: string; to: string; days: number; partial: boolean; projected: string; required: string | null }
type Goal = {
  month: string
  status: 'sem_meta' | 'ok' | 'meta_batida' | 'sem_projecao'
  target: string | null
  weeks: Week[]
  min_contribution_margin_pct: string | null
  contribution: { status: string; reason: string }
  gap?: string
  on_track?: boolean
  pct_projected_of_target?: string
  remaining_to_goal?: string
  required_per_day?: string | null
  projected_per_day?: string | null
}
type ScenarioCampaign = {
  campaign: string
  weeks_limited: number
  weeks: number
  extra_spend: string
  extra_revenue: string
  roas: string | null
  roas_target: string | null
  above_target: boolean | null
}
type Scenario = {
  kind: string
  status: 'ok' | 'sem_limite_por_orcamento' | 'empty'
  weeks_used: number
  /** Dias que a janela cobre. Ausente = semanas inteiras. Relatório por mês: 4 períodos podem ser 91 dias, não 4 semanas. */
  days_used?: number
  period: { from: string; to: string } | null
  assumptions: string[]
  campaigns: ScenarioCampaign[]
  totals: {
    rows_with_share: number
    budget_limited_rows: number
    extra_spend: string
    extra_revenue: string
    extra_spend_above_target: string
    extra_revenue_above_target: string
    budget_limited_spend_pct: string | null
  }
  per_week: { extra_spend: string; extra_revenue: string }
}
type BacktestRow = { month: string; cut_day: number; actual: string; error_pct: Record<Method, string | null> } & Record<Method, string | null>
type Backtest = {
  tests: number
  months: string[]
  cuts: number[]
  mape: Record<Method, string | null>
  worst_pct: string | null
  beats_baseline: boolean
  rows: BacktestRow[]
}
type Projection = {
  status: 'ok' | 'insufficient_history' | 'empty'
  message?: string
  reason?: string
  month: string
  as_of: string
  days_elapsed: number
  days_remaining: number
  actual_to_date: string | null
  actual_days: Array<{ date: string; value: string }>
  projection: { central: string; method: Method; error_band_pct: string; low: string; high: string } | null
  remaining_days: Array<{ date: string; projected: string }>
  baselines: { ritmo_do_mes: string | null; mes_anterior: string | null }
  backtest: Backtest | null
  previous_month: { month: string; total: string } | null
  growth_vs_previous_pct: string | null
  caveats: string[]
  run_rate: { central: string | null; validated: boolean; note: string } | null
  goal: Goal
  ads_scenario: Scenario
  data_notes: string[]
  data_as_of: string
  calculated_at: string
  source: string
  how_to_read: string[]
}

const METHOD_LABEL: Record<Method, string> = {
  dia_da_semana: 'Dia da semana',
  ritmo_do_mes: 'Ritmo do mês',
  mes_anterior: 'Repetir o mês anterior',
}
const METHOD_ORDER: Method[] = ['dia_da_semana', 'ritmo_do_mes', 'mes_anterior']

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const monthName = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`
const toInput = (value: string | null) => (value ? value.replace('.', ',') : '')
const isZero = (value: string) => Number(value) === 0
const unsigned = (value: string) => (value.startsWith('-') ? value.slice(1) : value)
const listJoin = (items: Array<string | number>) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}` : items.join(''))
const range = (from: string, to: string) => `${formatDate(from).slice(0, 5)} a ${formatDate(to).slice(0, 5)}`

/**
 * Quanto o mês deve fechar, quanto cada semana precisa render para a meta e quanto mais verba poderia render.
 * Tudo é calculado no servidor; esta tela só apresenta. A projeção vem com o erro medido contra meses anteriores
 * (não é intervalo de confiança), a meta é a digitada pelo usuário e o cenário de Ads é o melhor cenário estimado, não uma previsão.
 */
export function ProjectionView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const query = useQuery({ queryKey: ['projection'], queryFn: () => api<Projection>('/api/v1/management/projection') })
  return (
    <div className="content ab">
      <header className="ab-head">
        <div>
          <h2>Projeção e meta</h2>
          <p>Como o mês deve fechar, quanto cada semana precisa render para a meta e quanta verba de Ads isso pede.</p>
        </div>
      </header>
      <QueryBoundary query={query} lines={8}>
        {(data) => (data.status === 'empty' ? (
          <EmptyState
            title="Ainda não há vendas para projetar"
            description={data.message ?? 'Importe a planilha de vendas do Mercado Livre.'}
            action={onNavigate && <button type="button" className="primary-button" onClick={() => onNavigate('import')}>Importar planilha</button>}
          />
        ) : <Content data={data} onNavigate={onNavigate} />)}
      </QueryBoundary>
    </div>
  )
}

function Content({ data, onNavigate }: { data: Projection; onNavigate?: (view: string) => void }) {
  return (
    <>
      {data.data_notes.length > 0 && (
        <ul className="pj-notes">{data.data_notes.map((note) => <li key={note}>{note}</li>)}</ul>
      )}
      <MonthEnd data={data} />
      {data.backtest && data.projection && <BacktestBlock data={data} backtest={data.backtest} method={data.projection.method} />}
      <GoalBlock data={data} onNavigate={onNavigate} />
      <NextCyclePanel onNavigate={onNavigate} />
      <GoalBudgetPanel month={data.month} onNavigate={onNavigate} />
      {data.ads_scenario.status !== 'empty' && <ScenarioBlock scenario={data.ads_scenario} onNavigate={onNavigate} />}

      {data.caveats.length > 0 && (
        <section className="mv-card pj-panel" aria-label="Limites desta projeção">
          <h3>Limites desta projeção</h3>
          <ul className="pj-list">{data.caveats.map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
      )}
      <details className="cd-read">
        <summary>Como ler esta tela</summary>
        <ul>{data.how_to_read.map((line) => <li key={line}>{line}</li>)}</ul>
      </details>
      <SourceNote>
        {data.source} · dados até {formatDate(data.data_as_of)} · calculado em {formatDateTime(data.calculated_at)}
      </SourceNote>
    </>
  )
}

function MonthChart({ data }: { data: Projection }) {
  const pal = dvpPalette()
  const days = [
    ...data.actual_days.map((d) => ({ date: d.date, value: d.value, projected: false })),
    ...data.remaining_days.map((d) => ({ date: d.date, value: d.projected, projected: true })),
  ]
  if (days.length === 0) return null
  return (
    <div>
      <ul className="pj-legend" aria-label="Legenda do gráfico">
        <li><span className="pj-swatch pj-swatch--actual" aria-hidden="true" /> Realizado</li>
        <li><span className="pj-swatch pj-swatch--projected" aria-hidden="true" /> Projetado (média do dia da semana)</li>
      </ul>
      <Chart label="Vendas brutas da planilha por dia, realizadas e projetadas até o fim do mês"
        style={{ height: 220 }}
        option={{
          grid: { left: 70, right: 12, top: 12, bottom: 28 },
          tooltip: {
            trigger: 'axis',
            formatter: (params: Array<{ dataIndex: number }>) => {
              const day = days[params[0].dataIndex]
              if (!day) return ''
              return formatRichTooltip({
                title: formatDate(day.date),
                subtitle: day.projected ? 'Projeção por dia da semana' : 'Faturamento realizado',
                rows: [{ label: 'Vendas brutas', value: formatMoney(day.value), dotColor: day.projected ? C.blueSoft : pal.revenue, tone: 'info' }],
              })
            },
          },
          xAxis: {
            type: 'category',
            data: days.map((d) => d.date.slice(8, 10)),
            axisLabel: { color: C.n500, fontSize: 12 },
            axisLine: { lineStyle: { color: C.n300 } },
          },
          yAxis: {
            type: 'value',
            splitLine: { lineStyle: { color: C.n100 } },
            axisLabel: { color: C.n500, fontSize: 12, formatter: (value: number) => `R$ ${new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 0 }).format(value)}` },
          },
          series: [{
            type: 'bar',
            barMaxWidth: 18,
            // Valores só para desenhar; os números exibidos vêm do texto decimal da API.
            data: days.map((d) => ({
              value: Number(d.value),
              itemStyle: { color: d.projected ? C.blueSoft : pal.revenue, borderRadius: [4, 4, 0, 0] },
            })),
          }],
        }}
      />
    </div>
  )
}

function MonthEnd({ data }: { data: Projection }) {
  const p = data.projection
  const growth = data.growth_vs_previous_pct
  return (
    <section className="mv-card pj-panel" aria-label="Fechamento do mês">
      <h3>Fechamento de {monthName(data.month)}</h3>
      {p ? (
        <>
          <div className="pj-headline">
            <strong className="pj-big">{formatMoney(p.central)}</strong>
            <span>faturamento bruto projetado para o mês</span>
          </div>
          <p className="pj-sub">
            {formatMoney(p.low)} a {formatMoney(p.high)}: faixa de ±{formatPercent(p.error_band_pct)}, o erro médio medido no teste com meses anteriores. Não é intervalo estatístico.
          </p>
          <p className="pj-sub">
            Realizado até {formatDate(data.as_of)}: <strong>{formatMoney(data.actual_to_date)}</strong> em {data.days_elapsed} dia(s); faltam {data.days_remaining}.
            {growth != null && data.previous_month && <> Contra {monthName(data.previous_month.month)} ({formatMoney(data.previous_month.total)}): <strong>{formatPercent(growth, { signed: true })}</strong>.</>}
          </p>
        </>
      ) : (
        <>
          <p className="pj-sub">{data.reason}</p>
          {data.run_rate?.central && (
            <div className="pj-headline">
              <strong className="pj-big">{formatMoney(data.run_rate.central)}</strong>
              <span>se o mês mantiver o ritmo até agora</span>
            </div>
          )}
          {data.run_rate && <p className="pj-sub"><StatusPill tone="warning">Não foi validado</StatusPill> {data.run_rate.note}</p>}
          <p className="pj-sub">Realizado até {formatDate(data.as_of)}: <strong>{formatMoney(data.actual_to_date)}</strong>.</p>
        </>
      )}
      <MonthChart data={data} />
    </section>
  )
}

function BacktestBlock({ data, backtest, method }: { data: Projection; backtest: Backtest; method: Method }) {
  const values: Record<Method, string | null> = {
    dia_da_semana: data.projection?.central ?? null,
    ritmo_do_mes: data.baselines.ritmo_do_mes,
    mes_anterior: data.baselines.mes_anterior,
  }
  return (
    <section className="mv-card pj-panel" aria-label="Teste do método">
      <h3>Quanto confiar nesta projeção</h3>
      <p className="pj-sub">
        {backtest.tests} testes com meses anteriores ({backtest.months.map(monthName).join(', ')}): cada teste projeta o mês usando só os dados até o dia {listJoin(backtest.cuts)} e compara com o total real.
        {' '}Pior erro medido: {formatPercent(backtest.worst_pct)}.
      </p>
      <div className="table-wrap">
        <table className="mv-table ab-table" aria-label="Erro de cada método no teste">
          <thead><tr><th>Método</th><th className="num">Erro médio no teste</th><th className="num">Projeção para o mês</th></tr></thead>
          <tbody>
            {METHOD_ORDER.map((code) => (
              <tr key={code}>
                <td>{METHOD_LABEL[code]}{method === code ? ' (usado)' : ''}</td>
                <td className="num">{formatPercent(backtest.mape[code])}</td>
                <td className="num">{formatMoney(values[code], 'BRL', 'Indisponível')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!backtest.beats_baseline && (
        <p className="pj-sub">O método do dia da semana não errou menos que o ritmo do mês no teste; por isso a projeção usa o ritmo do mês.</p>
      )}
      <details className="cd-evidence">
        <summary>Ver os {backtest.tests} testes</summary>
        <div className="table-wrap">
          <table className="mv-table ab-table" aria-label="Testes com meses anteriores">
            <thead><tr><th>Mês</th><th className="num">Corte (dia)</th><th className="num">Real</th><th className="num">Dia da semana</th><th className="num">Erro</th></tr></thead>
            <tbody>
              {backtest.rows.map((row) => (
                <tr key={`${row.month}-${row.cut_day}`}>
                  <td>{monthName(row.month)}</td>
                  <td className="num">{row.cut_day}</td>
                  <td className="num">{formatMoney(row.actual)}</td>
                  <td className="num">{formatMoney(row.dia_da_semana)}</td>
                  <td className="num">{formatPercent(row.error_pct.dia_da_semana)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}

function GoalBlock({ data, onNavigate }: { data: Projection; onNavigate?: (view: string) => void }) {
  const goal = data.goal
  const queryClient = useQueryClient()
  const [goalDraft, setGoalDraft] = useState<string | null>(null)
  const [marginDraft, setMarginDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  const save = useMutation({
    mutationFn: (body: Record<string, string | null>) => api<{ saved: number }>(
      '/api/v1/management/revenue-goal', { method: 'PUT', body: JSON.stringify({ month: goal.month, ...body }) },
    ),
    onSuccess: async () => {
      setGoalDraft(null)
      setMarginDraft(null)
      setSaved('Salvo. O histórico anterior fica guardado.')
      await queryClient.invalidateQueries({ queryKey: ['projection'] }, { cancelRefetch: false })
      await queryClient.invalidateQueries({ queryKey: ['goal-budget'] }, { cancelRefetch: false })
    },
    onError: (err: Error) => setError(err.message),
  })

  const submitGoal = () => {
    setError('')
    setSaved('')
    if (goalDraft == null) return
    const parsed = parseMoneyInput(goalDraft)
    if (parsed === 'invalid') {
      setError('Valor inválido. Use, por exemplo, 250.000,00.')
      return
    }
    save.mutate({ target: parsed })
  }
  const submitMargin = () => {
    setError('')
    setSaved('')
    if (marginDraft == null) return
    const parsed = parseMoneyInput(marginDraft)
    if (parsed === 'invalid') {
      setError('Margem inválida. Use, por exemplo, 3 ou 3,5.')
      return
    }
    save.mutate({ min_contribution_margin_pct: parsed })
  }

  const gap = goal.gap
  return (
    <section className="mv-card pj-panel" aria-label="Meta do mês">
      <h3>Meta de {monthName(goal.month)}</h3>
      <div className="pj-form">
        <label className="ab-month">
          Meta de faturamento bruto de {monthName(goal.month)} (R$)
          <input
            inputMode="decimal"
            placeholder="Ex.: 250.000,00"
            value={goalDraft ?? toInput(goal.target)}
            onChange={(event) => setGoalDraft(event.target.value)}
          />
        </label>
        <button type="button" className="primary-button" onClick={submitGoal} disabled={save.isPending || goalDraft == null}>Salvar meta</button>
      </div>
      {error && <p className="pj-error" role="alert">{error}</p>}
      {saved && <p className="pj-saved" role="status">{saved}</p>}

      {goal.status === 'sem_meta' && <p className="pj-sub">Digite a meta do mês para ver quanto cada semana precisa render. O app não define meta sozinho.</p>}
      {goal.status === 'sem_projecao' && <p className="pj-sub">A meta semanal precisa de uma projeção validada; veja o motivo acima.</p>}
      {goal.status === 'meta_batida' && <p className="pj-sub">O realizado até {formatDate(data.as_of)} já passou da meta de {formatMoney(goal.target)}.</p>}
      {goal.status === 'ok' && gap != null && (
        <p className="pj-sub">
          A projeção de {formatMoney(data.projection?.central)} fica <strong>{formatMoney(unsigned(gap))} {gap.startsWith('-') ? 'acima' : 'abaixo'} da meta</strong>
          {' '}({formatPercent(goal.pct_projected_of_target)} da meta). Faltam {formatMoney(goal.remaining_to_goal)}: são {formatMoney(goal.required_per_day)} por dia, contra {formatMoney(goal.projected_per_day)} por dia no ritmo projetado.
        </p>
      )}

      {goal.weeks.length > 0 && (
        <div className="table-wrap">
          <table className="mv-table ab-table" aria-label="Ritmo semanal para a meta">
            <thead><tr><th>Semana</th><th className="num">Projetado pelo método</th><th className="num">Necessário para a meta</th></tr></thead>
            <tbody>
              {goal.weeks.map((week) => (
                <tr key={week.from}>
                  <td>{range(week.from, week.to)}<small>{week.days} dia(s){week.partial ? ' · semana parcial do mês' : ''}</small></td>
                  <td className="num">{formatMoney(week.projected)}</td>
                  <td className="num">{formatMoney(week.required, 'BRL', '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="pj-margin" role="group" aria-label="Margem de contribuição">
        <p className="pj-sub">{goal.min_contribution_margin_pct ? `Margem de contribuição mínima de ${goal.min_contribution_margin_pct}%.` : 'Sem margem mínima definida.'}</p>
        <p className="pj-sub"><StatusPill tone="neutral">Indisponível</StatusPill> {goal.contribution.reason}</p>
        <div className="pj-form">
          <label className="ab-month">
            Margem mínima de contribuição (%)
            <input
              inputMode="decimal"
              value={marginDraft ?? toInput(goal.min_contribution_margin_pct)}
              onChange={(event) => setMarginDraft(event.target.value)}
            />
          </label>
          <button type="button" className="secondary-button" onClick={submitMargin} disabled={save.isPending || marginDraft == null}>Salvar margem</button>
          {onNavigate && <button type="button" className="link-button" onClick={() => onNavigate('costs')}>Informar custos</button>}
        </div>
      </div>
    </section>
  )
}

/** Janela do cenário em palavras: semanas inteiras como sempre; relatório por mês diz os dias (4 blocos de mês não são 4 semanas). */
const wholeWeeks = (scenario: Scenario): boolean => scenario.days_used == null || scenario.days_used === scenario.weeks_used * 7
const windowText = (scenario: Scenario): string => (
  wholeWeeks(scenario)
    ? `${scenario.weeks_used} semana(s)`
    : `${scenario.days_used} dias (${((scenario.days_used ?? 0) / 7).toFixed(1).replace('.', ',')} semanas)`
)

function ScenarioBlock({ scenario, onNavigate }: { scenario: Scenario; onNavigate?: (view: string) => void }) {
  const totals = scenario.totals
  const weekly = wholeWeeks(scenario)
  const unit = weekly ? 'campanhas-semana' : 'campanhas-período'
  return (
    <section className="mv-card pj-panel" aria-label="Cenário de Ads">
      <h3>Cenário de Ads: e se a verba não limitasse?</h3>
      <p className="pj-sub"><StatusPill tone="warning">Melhor cenário estimado</StatusPill> Hipótese para decidir onde testar, não é previsão nem lucro.</p>

      {scenario.status === 'sem_limite_por_orcamento' && (
        <p className="pj-sub">
          Nenhuma {weekly ? 'campanha-semana' : 'campanha-período'} esgotou o orçamento do dia {weekly ? 'nas últimas' : 'em'} {windowText(scenario)}: a verba não limitou as impressões. O que trava é classificação, e mais verba não resolve isso.
        </p>
      )}

      {scenario.status === 'ok' && (
        <>
          <p className="pj-sub">
            {formatPercent(totals.budget_limited_spend_pct)} do gasto em Ads ocorreu em {unit} que esgotaram o orçamento do dia ({totals.budget_limited_rows} de {totals.rows_with_share}).
          </p>
          <p className="pj-sub">
            No melhor caso, se elas tivessem recebido a verba que faltou: até <strong>+{formatMoney(totals.extra_spend)}</strong> de gasto e <strong>+{formatMoney(totals.extra_revenue)}</strong> de receita atribuída em {windowText(scenario)}
            {' '}({formatMoney(scenario.per_week.extra_revenue)} por semana).
          </p>
          {isZero(totals.extra_revenue_above_target) ? (
            <p className="pj-sub"><strong>Nenhuma campanha limitada por orçamento está acima do ROAS objetivo</strong>: o diagnóstico não recomenda mais verba nelas agora.</p>
          ) : (
            <p className="pj-sub">
              Só nas campanhas acima do ROAS objetivo: <strong>+{formatMoney(totals.extra_spend_above_target)}</strong> de gasto e até <strong>+{formatMoney(totals.extra_revenue_above_target)}</strong> de receita atribuída.
            </p>
          )}
          <div className="table-wrap">
            <table className="mv-table ab-table" aria-label="Campanhas limitadas por orçamento">
              <thead>
                <tr><th>Campanha</th><th className="num">{weekly ? 'Semanas limitadas' : 'Períodos limitados'}</th><th className="num">Retorno (ROAS)</th><th className="num">Gasto extra (teto)</th><th className="num">Receita extra (teto)</th></tr>
              </thead>
              <tbody>
                {scenario.campaigns.map((c) => (
                  <tr key={c.campaign}>
                    <td>{c.campaign}</td>
                    <td className="num">{c.weeks_limited} de {c.weeks}</td>
                    <td className="num">
                      <strong>{formatMultiple(c.roas)}</strong>
                      <small>{c.roas_target ? `objetivo ${formatMultiple(c.roas_target)}` : 'sem objetivo informado'}</small>
                      {c.above_target != null && (
                        <StatusPill tone={c.above_target ? 'positive' : 'warning'}>{c.above_target ? 'Acima do objetivo' : 'Abaixo do objetivo'}</StatusPill>
                      )}
                    </td>
                    <td className="num">{formatMoney(c.extra_spend)}</td>
                    <td className="num">{formatMoney(c.extra_revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {onNavigate && <p className="pj-sub"><button type="button" className="link-button" onClick={() => onNavigate('ads-diagnosis')}>Ver o diagnóstico de campanhas</button></p>}
        </>
      )}

      <details className="cd-read">
        <summary>Premissas e limites do cenário</summary>
        <ul>{scenario.assumptions.map((line) => <li key={line}>{line}</li>)}</ul>
      </details>
    </section>
  )
}
