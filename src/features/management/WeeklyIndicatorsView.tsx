import { useState } from 'react'
import ReactECharts from 'echarts-for-react'
import { useQuery } from '@tanstack/react-query'
import { EmptyState, SourceNote } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { decimalSign, formatDate, formatDateTime, formatDecimal, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'

type Unit = 'currency' | 'percent' | 'multiple' | 'count'
type Tone = 'good' | 'bad' | 'neutral'
type Indicator = {
  id: string
  label: string
  unit: Unit
  better: 'up' | 'down' | null
  values: Array<string | null>
  changes: Array<string | null>
}
type Weekly = {
  status: 'ok' | 'sem_dados'
  weeks: Array<{ from: string; to: string; campaigns: number }>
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
  return (
    <div className="content ab">
      <header className="ab-head">
        <div>
          <h2>Indicadores por semana</h2>
          <p>Gasto, retorno e funil dos anúncios, com o faturamento da loja ao lado e a variação contra a semana anterior.</p>
        </div>
        <label className="ab-month">
          Semanas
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

function Content({ data }: { data: Weekly }) {
  const [chartId, setChartId] = useState('attributed_revenue')
  const last = data.weeks.length - 1
  const byId = new Map(data.indicators.map((i) => [i.id, i]))
  const chartIndicator = byId.get(chartId) ?? data.indicators[0]
  return (
    <>
      <p className="cd-period">
        Últimas {data.weeks.length} semana(s) completa(s), de {formatDate(data.weeks[0].from)} a {formatDate(data.weeks[last].to)}.
        {data.excluded_partial.length > 0 && (
          <> Fora das contas por serem períodos curtos: {data.excluded_partial.map((p) => `${formatDate(p.from)}${p.from === p.to ? '' : ` a ${formatDate(p.to)}`} (${p.days} dia${p.days === 1 ? '' : 's'})`).join('; ')}.</>
        )}
      </p>
      <PlacementNote filled={data.filled_from_placement ?? []} />

      <section className="mv-card pj-panel" aria-label="Última semana completa">
        <h3>Última semana completa: <span>{weekLabel(data.weeks[last].from, data.weeks[last].to)}</span></h3>
        <div className="mv-tiles mv-tiles--ads">
          {HEADLINE.map((id) => {
            const indicator = byId.get(id)
            if (!indicator) return null
            return (
              <article className="mv-tile" key={id}>
                <span className="mv-tile__label">{indicator.label}</span>
                <strong className="mv-tile__value">{formatValue(indicator.values[last], indicator.unit) ?? 'indisponível'}</strong>
                <span className="mv-tile__foot"><Change change={indicator.changes[last]} indicator={indicator} /> contra a semana anterior</span>
              </article>
            )
          })}
        </div>
      </section>

      <section className="mv-card pj-panel" aria-label="Gráfico semanal">
        <div className="wi-chart-head">
          <h3>{chartIndicator.label} por semana</h3>
          <label className="ab-month">
            Indicador do gráfico
            <select value={chartIndicator.id} onChange={(event) => setChartId(event.target.value)}>
              {data.indicators.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
            </select>
          </label>
        </div>
        <WeekChart data={data} indicator={chartIndicator} />
      </section>

      <section className="mv-card" aria-label="Tabela semanal">
        <div className="table-wrap">
          <table className="mv-table ab-table wi-table" aria-label="Indicadores por semana">
            <thead>
              <tr>
                <th>Indicador</th>
                {data.weeks.map((w) => <th key={w.from} className="num">{weekLabel(w.from, w.to)}</th>)}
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
                      return (
                        <td key={data.weeks[index].from} className="num">
                          {text ? <strong>{text}</strong> : <span className="wi-na">indisponível</span>}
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
        <p className="cd-muted wi-foot">Verde melhorou e vermelho piorou contra a semana anterior; gasto, impressões e cliques não têm lado melhor e ficam cinza.</p>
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

function WeekChart({ data, indicator }: { data: Weekly; indicator: Indicator }) {
  const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })
  const axis = (value: number) => {
    if (indicator.unit === 'currency') return `R$ ${compact.format(value)}`
    if (indicator.unit === 'percent') return `${value}%`
    if (indicator.unit === 'multiple') return `${value}x`
    return compact.format(value)
  }
  return (
    <ReactECharts
      style={{ height: 220 }}
      option={{
        animation: false,
        grid: { left: 70, right: 12, top: 12, bottom: 28 },
        tooltip: {
          trigger: 'axis',
          formatter: (params: Array<{ dataIndex: number }>) => {
            const index = params[0].dataIndex
            const week = data.weeks[index]
            return `${weekLabel(week.from, week.to)}<br/>${formatValue(indicator.values[index], indicator.unit) ?? 'indisponível'}`
          },
        },
        xAxis: {
          type: 'category',
          data: data.weeks.map((w) => formatDate(w.from).slice(0, 5)),
          axisLabel: { color: '#64748b', fontSize: 11 },
          axisLine: { lineStyle: { color: '#cbd2de' } },
        },
        yAxis: {
          type: 'value',
          splitLine: { lineStyle: { color: '#eef1f6' } },
          axisLabel: { color: '#64748b', fontSize: 11, formatter: axis },
        },
        series: [{
          type: 'bar',
          barMaxWidth: 36,
          // Valores só para desenhar; os números exibidos vêm do texto decimal da API. Indisponível fica sem barra.
          data: indicator.values.map((value) => ({
            value: value == null ? null : Number(value),
            itemStyle: { color: '#2f6fed', borderRadius: [4, 4, 0, 0] },
          })),
        }],
      }}
    />
  )
}
