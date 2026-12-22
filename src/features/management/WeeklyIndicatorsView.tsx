import { useState } from 'react'
import { Chart } from '../../design-system/Chart'
import { useQuery } from '@tanstack/react-query'
import { Callout, EmptyState, SourceNote } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { decimalSign, formatDate, formatDateTime, formatDecimal, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'

import { C, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
type Unit = 'currency' | 'percent' | 'multiple' | 'count'
type Tone = 'good' | 'bad' | 'neutral'
type Indicator = {
  id: string
  label: string
  unit: Unit
  better: 'up' | 'down' | null
  values: Array<string | null>
  changes: Array<string | null>
  /** Total que cresce com os dias do período (gasto, receita, pedidos…); razão (ROAS, ACOS…) é `false`. */
  additive?: boolean
  /** Média por dia do total, para comparar períodos de tamanhos diferentes. `null` nas razões. */
  per_day?: Array<string | null> | null
}
type Weekly = {
  status: 'ok' | 'sem_dados'
  /** `false` quando o relatório não veio em semanas de 7 dias (ex.: blocos de mês). Ausente = semanas. */
  regular?: boolean
  weeks: Array<{ from: string; to: string; days?: number; campaigns: number; comparable_with_previous?: boolean }>
  excluded_partial: Array<{ from: string; to: string; days: number }>
  filled_from_placement?: Array<{ week_from: string; whole_week: boolean; campaigns: Array<{ campaign: string; spend: string | null }> }>
  indicators: Indicator[]
  data_as_of: string | null
  calculated_at: string
  source: string
  how_to_read: string[]
}

const WEEK_OPTIONS = [4, 8, 12, 26]
const GROUPS: Array<{ title: string; ids: string[] }> = [
  { title: 'Loja', ids: ['gross_sales'] },
  { title: 'Investimento e retorno', ids: ['spend', 'attributed_revenue', 'tacos', 'roas', 'acos'] },
  { title: 'Funil dos anúncios', ids: ['impressions', 'clicks', 'ctr', 'cpc', 'orders', 'cvr'] },
]
const HEADLINE = ['spend', 'attributed_revenue', 'roas', 'acos']

const weekLabel = (from: string, to: string) => `${formatDate(from).slice(0, 5)} a ${formatDate(to).slice(0, 5)}`

function formatValue(value: string | null, unit: Unit): string | null {
  if (value == null) return null
  if (unit === 'currency') return formatMoney(value)
  if (unit === 'percent') return formatPercent(value, { decimals: 2 })
  if (unit === 'multiple') return formatMultiple(value)
  return formatInteger(Number(value))
}

/** Média por dia do total (ex.: "R$ 200,00/dia"). Vem calculada do servidor; aqui só se formata. */
function formatPerDay(value: string | null | undefined, unit: Unit): string | null {
  if (value == null) return null
  return `${unit === 'currency' ? formatMoney(value) : formatDecimal(value, 1)}/dia`
}

/** Total de período vira "por dia" no gráfico quando o relatório não é semanal: totais de durações diferentes enganam. */
const isDaily = (indicator: Indicator, regular: boolean): boolean => !regular && indicator.additive === true && indicator.per_day != null

const chartTitle = (indicator: Indicator, regular: boolean): string => (
  isDaily(indicator, regular)
    ? `${indicator.label} por dia (média de cada período)`
    : `${indicator.label} por ${regular ? 'semana' : 'período'}`
)

function tone(change: string, better: Indicator['better']): Tone {
  const sign = decimalSign(change)
  if (!better || sign === 0 || sign == null) return 'neutral'
  return (sign === 1) === (better === 'up') ? 'good' : 'bad'
}

function Change({ change, indicator }: { change: string | null; indicator: Indicator }) {
  if (change == null) return <small className="wi-change" data-tone="none">sem comparação</small>
  const sign = decimalSign(change)
  const prefix = sign === 1 ? '+' : ''
  const text = indicator.unit === 'percent' ? `${prefix}${formatDecimal(change, 2)} p.p.` : `${prefix}${formatDecimal(change, 1)}%`
  return <small className="wi-change" data-tone={tone(change, indicator.better)}>{text}</small>
}

/**
 * Indicadores semanais de Ads e da loja, lado a lado e com a variação contra a semana anterior. Tudo vem calculado
 * do servidor (razão das somas, nunca média de taxas; ausente é "indisponível", não zero). A tela só apresenta.
 */
export function WeeklyIndicatorsView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const [weeks, setWeeks] = useState(8)
  const query = useQuery({
    queryKey: ['weekly-indicators', weeks],
    queryFn: () => api<Weekly>(`/api/v1/management/weekly-indicators?weeks=${weeks}`),
  })
  // O nome da tela segue o que o relatório realmente é: blocos de mês não são "semanas".
  const regular = query.data?.regular !== false
  return (
    <div className="content ab">
      <header className="ab-head">
        <div>
          <h2>{regular ? 'Indicadores por semana' : 'Indicadores por período'}</h2>
          <p>
            {regular
              ? 'Gasto, retorno e funil dos anúncios, com o faturamento da loja ao lado e a variação contra a semana anterior.'
              : 'Gasto, retorno e funil dos anúncios. Cada coluna é um período do relatório, com a sua duração; a variação só aparece entre períodos comparáveis.'}
          </p>
        </div>
        <label className="ab-month">
          {regular ? 'Semanas' : 'Períodos'}
          <select value={weeks} onChange={(event) => setWeeks(Number(event.target.value))}>
            {WEEK_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </header>
      <QueryBoundary query={query} lines={8}>
        {(data) => (data.status === 'sem_dados' ? (
          <EmptyState
            title="Ainda não há relatório de campanha"
            description="Exporte em Mercado Ads › Campanhas, escolha semanas fechadas (segunda a domingo) e envie em Importar planilhas."
            action={onNavigate && <button type="button" className="primary-button" onClick={() => onNavigate('import')}>Importar planilha</button>}
          />
        ) : <Content data={data} />)}
      </QueryBoundary>
    </div>
  )
}

const spent = (value: string | null): boolean => value !== null && !/^-?0+(\.0+)?$/.test(value)

/** Semanas em que o relatório por espaço completou o de campanha (campanhas encerradas ou semanas antes dele). */
function PlacementNote({ filled }: { filled: NonNullable<Weekly['filled_from_placement']> }) {
  const whole = filled.filter((w) => w.whole_week)
  const mixed = filled.filter((w) => !w.whole_week && w.campaigns.some((c) => spent(c.spend)))
  if (!whole.length && !mixed.length) return null
  return (
    <p className="cd-period" aria-label="Campanhas completadas pelo relatório por espaço">
      {whole.length > 0 && (
        <>Semana(s) {whole.map((w) => formatDate(w.week_from).slice(0, 5)).join(', ')}: só o relatório Campanhas por espaço cobre; os valores vêm dele. </>
      )}
      {mixed.length > 0 && (
        <>Campanhas que não estão no relatório de campanha (encerradas) e entraram pelo relatório por espaço:{' '}
          {mixed.map((w) => `${formatDate(w.week_from).slice(0, 5)}: ${w.campaigns.filter((c) => spent(c.spend)).map((c) => `${c.campaign} ${formatMoney(c.spend)}`).join(', ')}`).join('; ')}.</>
      )}
    </p>
  )
}

/** Aviso quando o relatório não veio em semanas: a duração de cada período muda o que se pode comparar. */
function PeriodNotice({ weeks }: { weeks: Weekly['weeks'] }) {
  const days = weeks.map((week) => week.days).filter((value): value is number => value != null)
  const range = days.length ? `de ${Math.min(...days)} a ${Math.max(...days)} dias` : 'de durações diferentes'
  return (
    <Callout tone="warning" title="O relatório não está dividido em semanas">
      Os períodos têm {range}. Gasto, receita e pedidos crescem com os dias, então só se comparam períodos da mesma duração
      (ou dois meses inteiros); ROAS, ACOS, CTR, CPC e conversão são razões e comparam sempre. O gráfico mostra a média por dia.
      Para a tendência semanal, exporte o relatório de campanha por semana (segunda a domingo).
    </Callout>
  )
}

function Content({ data }: { data: Weekly }) {
  const [chartId, setChartId] = useState('attributed_revenue')
  const regular = data.regular !== false
  const last = data.weeks.length - 1
  const lastWeek = data.weeks[last]
  const previousWeek = last > 0 ? data.weeks[last - 1] : null
  const byId = new Map(data.indicators.map((i) => [i.id, i]))
  const chartIndicator = byId.get(chartId) ?? data.indicators[0]
  return (
    <>
      <p className="cd-period">
        {regular ? `Últimas ${data.weeks.length} semana(s) completa(s)` : `Últimos ${data.weeks.length} período(s) completo(s)`}
        , de {formatDate(data.weeks[0].from)} a {formatDate(lastWeek.to)}.
        {data.excluded_partial.length > 0 && (
          <> Fora das contas por serem períodos curtos: {data.excluded_partial.map((p) => `${formatDate(p.from)}${p.from === p.to ? '' : ` a ${formatDate(p.to)}`} (${p.days} dia${p.days === 1 ? '' : 's'})`).join('; ')}.</>
        )}
      </p>
      <PlacementNote filled={data.filled_from_placement ?? []} />
      {!regular && <PeriodNotice weeks={data.weeks} />}

      <section className="mv-card pj-panel" aria-label={regular ? 'Última semana completa' : 'Último período'}>
        <h3>
          {regular ? 'Última semana completa' : 'Último período'}:{' '}
          <span>{weekLabel(lastWeek.from, lastWeek.to)}{!regular && lastWeek.days != null ? ` · ${lastWeek.days} dias` : ''}</span>
        </h3>
        <div className="mv-tiles mv-tiles--ads">
          {HEADLINE.map((id) => {
            const indicator = byId.get(id)
            if (!indicator) return null
            // Total de período de duração diferente não se compara: o gasto cresce com os dias. Razão compara sempre.
            const notComparable = !regular && indicator.additive === true && !lastWeek.comparable_with_previous && previousWeek != null
            return (
              <article className="mv-tile" key={id}>
                <span className="mv-tile__label">{indicator.label}</span>
                <strong className="mv-tile__value">{formatValue(indicator.values[last], indicator.unit) ?? 'indisponível'}</strong>
                <span className="mv-tile__foot">
                  {notComparable ? (
                    <small className="wi-change" data-tone="none">não comparável ({previousWeek.days} × {lastWeek.days} dias)</small>
                  ) : (
                    <><Change change={indicator.changes[last]} indicator={indicator} /> contra {regular ? 'a semana anterior' : 'o período anterior'}</>
                  )}
                </span>
              </article>
            )
          })}
        </div>
      </section>

      <section className="mv-card pj-panel" aria-label={regular ? 'Gráfico semanal' : 'Gráfico por período'}>
        <div className="wi-chart-head">
          <h3>{chartTitle(chartIndicator, regular)}</h3>
          <label className="ab-month">
            Indicador do gráfico
            <select value={chartIndicator.id} onChange={(event) => setChartId(event.target.value)}>
              {data.indicators.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
            </select>
          </label>
        </div>
        <WeekChart data={data} indicator={chartIndicator} regular={regular} />
      </section>

      <section className="mv-card" aria-label={regular ? 'Tabela semanal' : 'Tabela por período'}>
        <div className="table-wrap">
          <table className="mv-table ab-table wi-table" aria-label={regular ? 'Indicadores por semana' : 'Indicadores por período'}>
            <thead>
              <tr>
                <th>Indicador</th>
                {data.weeks.map((w) => (
                  <th key={w.from} className="num">
                    {weekLabel(w.from, w.to)}
                    {!regular && w.days != null && <small className="wi-days">{w.days} dias</small>}
                  </th>
                ))}
              </tr>
            </thead>
            {GROUPS.map((group) => (
              <tbody key={group.title}>
                <tr className="wi-group"><th colSpan={data.weeks.length + 1} scope="colgroup">{group.title}</th></tr>
                {group.ids.map((id) => byId.get(id)).filter((i): i is Indicator => Boolean(i)).map((indicator) => (
                  <tr key={indicator.id}>
                    <th scope="row">{indicator.label}</th>
                    {indicator.values.map((value, index) => {
                      const text = formatValue(value, indicator.unit)
                      const perDay = !regular && indicator.additive ? formatPerDay(indicator.per_day?.[index], indicator.unit) : null
                      return (
                        <td key={data.weeks[index].from} className="num">
                          {text ? <strong>{text}</strong> : <span className="wi-na">indisponível</span>}
                          {text && perDay && <small className="wi-perday">{perDay}</small>}
                          {text && index > 0 && indicator.changes[index] != null && <Change change={indicator.changes[index]} indicator={indicator} />}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
        <p className="cd-muted wi-foot">
          {regular
            ? 'Verde melhorou e vermelho piorou contra a semana anterior; gasto, impressões e cliques não têm lado melhor e ficam cinza.'
            : 'Verde melhorou e vermelho piorou contra o período anterior comparável; gasto, impressões e cliques não têm lado melhor e ficam cinza. Sob cada total está a média por dia.'}
        </p>
      </section>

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

function WeekChart({ data, indicator, regular }: { data: Weekly; indicator: Indicator; regular: boolean }) {
  const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })
  // Relatório fora de semanas: o total de um período de 31 dias não é comparável ao de 11. O gráfico usa a média por dia.
  const daily = isDaily(indicator, regular)
  const series = daily ? (indicator.per_day ?? []) : indicator.values
  const axis = (value: number) => {
    if (indicator.unit === 'currency') return `R$ ${compact.format(value)}`
    if (indicator.unit === 'percent') return `${value}%`
    if (indicator.unit === 'multiple') return `${value}x`
    return compact.format(value)
  }
  const pal = dvpPalette()
  return (
    <Chart label={chartTitle(indicator, regular)}
      style={{ height: 220 }}
      option={{
        grid: { left: 70, right: 12, top: 12, bottom: 28 },
        tooltip: {
          trigger: 'axis',
          formatter: (params: Array<{ dataIndex: number }>) => {
            const index = params[0].dataIndex
            const week = data.weeks[index]
            const shown = daily ? formatPerDay(series[index], indicator.unit) : formatValue(series[index] ?? null, indicator.unit)
            return formatRichTooltip({
              title: weekLabel(week.from, week.to),
              subtitle: !regular && week.days != null ? `${week.days} dias no bloco` : null,
              rows: [{ label: indicator.label, value: shown ?? 'Indisponível', dotColor: pal.revenue, tone: 'info' }],
            })
          },
        },
        xAxis: {
          type: 'category',
          data: data.weeks.map((w) => formatDate(w.from).slice(0, 5)),
          axisLabel: { color: C.n500, fontSize: 12 },
          axisLine: { lineStyle: { color: C.n300 } },
        },
        yAxis: {
          type: 'value',
          splitLine: { lineStyle: { color: C.n100 } },
          axisLabel: { color: C.n500, fontSize: 12, formatter: axis },
        },
        series: [{
          type: 'bar',
          barMaxWidth: 36,
          // Valores só para desenhar; os números exibidos vêm do texto decimal da API. Indisponível fica sem barra.
          data: series.map((value) => ({
            value: value == null ? null : Number(value),
            itemStyle: { color: pal.revenue, borderRadius: [4, 4, 0, 0] },
          })),
        }],
      }}
    />
  )
}
