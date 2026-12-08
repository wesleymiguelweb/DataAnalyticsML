import { useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import ReactECharts from 'echarts-for-react'
import { ArrowRight, BookOpen } from 'lucide-react'
import { Callout, Skeleton } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { formatDate, formatDateTime, formatDecimal, formatMoney, formatPercent } from '../../lib/format'
import { ProfitSettings } from '../settings/ProfitSettings'
import './StoryView.css'

// Paleta validada (skill de visualização): série 1 azul, série 2 laranja, queda vermelho, alta água.
// Laranja e água ficam abaixo de 3:1 sobre o branco: toda barra delas leva rótulo visível.
const C = {
  blue: '#257de0',
  blueLight: '#84b9f3',
  orange: '#f47230',
  red: '#ec4647',
  aqua: '#00b894',
  ink: '#20283a',
  ink2: '#64748b',
  grid: '#eef1f5',
  axis: '#c2c8d2',
  unknown: '#e7e9ee',
}

type Kpi = { value: string | null; change_pct?: string | null; change_pp?: string | null; max?: string | null; source?: string | null; basis?: string }
type Week = { week_start: string; days: number; partial: boolean; faturamento_bruto: string | null; pedidos: string | null }
type Mover = { listing_id: string; title: string | null; change_abs: string | null; current: string | null; previous: string | null }
type FlowStep = { id: string; label: string; value: string | null; kind: 'total' | 'out' | 'in' | 'unknown' }
type Action = { id: string; impact: string | null; impact_label: string | null; title: string; detail: string; view: string }
type Gap = { id: string; title: string; detail: string; blocks?: string | null; view?: string | null; action?: string | null }
type TrafficBlock = { status: string; source: string | null; visits_per_day?: string | null; conversion_pct?: string | null; note?: string | null }
type Source = { id: string; label: string; to: string | null; imported_at: string | null; status?: string }
type Story = {
  status: 'ok' | 'empty'
  message?: string
  month: string
  data_as_of?: string | null
  imported_at?: string | null
  calculated_at?: string
  sources?: Source[]
  label: string
  previous_label: string
  headline: { title: string; subtitle: string }
  kpis: Record<'gross' | 'orders' | 'ticket' | 'repasse_pct' | 'tacos' | 'acos', Kpi>
  chapters: {
    happened: { text: string[]; weeks: Week[] }
    why: {
      text: string[]
      decomposition: { available: boolean; unit?: string; start?: string; volume_effect?: string; ticket_effect?: string; end?: string }
      traffic?: { available: boolean; current: TrafficBlock; previous: TrafficBlock; visits_change_pct?: string; conversion_change_pct?: string }
      gains: Mover[]
      drops: Mover[]
    }
    flow: { text: string[]; steps: FlowStep[] }
    ads: { text: string[]; pareto: { points: Array<{ spend_pct: string; revenue_pct: string }>; marker_90: { spend_pct: string; revenue_pct: string; listings: number } | null } | null; suggestion_basis: string | null }
    brands: { text: string[]; rows: Array<{ brand: string; revenue_share: string | null; spend_share: string | null }> }
    actions: { items: Action[] }
    trust: { items: Gap[]; assumptions: { tax_rate: string | null; min_margin: string | null; cost_coverage_pct: string | null } }
  }
}

// Rótulos curtos no eixo da cascata (o texto completo fica na dica ao passar o mouse e no capítulo).
const FLOW_LABELS: Record<string, string> = {
  faturamento: 'Bruto', tarifa: 'Tarifa', frete: 'Frete', outros: 'Cancel. e ajustes', cancelamentos: 'Cancel. e devol.',
  bonus: 'Bônus ML', ajustes: 'Sem coluna', repasse: 'Na conta',
  ads: 'Ads', imposto: 'Imposto', cmv: 'Produto', sobra: 'Sobra',
}
const n = (value: string | number | null | undefined, places = 0) => formatDecimal(value == null ? null : String(value), places) ?? '—'
const short = (text: string | null, size = 34) => (!text ? '' : text.length > size ? `${text.slice(0, size - 1)}…` : text)
const axisText = { color: C.ink2, fontSize: 11 }
const tooltipBase = { trigger: 'axis' as const, backgroundColor: '#20283a', borderWidth: 0, textStyle: { color: '#fff', fontSize: 12 } }

function Delta({ value, unit = '%', invert = false }: { value: string | null | undefined; unit?: string; invert?: boolean }) {
  if (value == null) return null
  const v = Number(value)
  const good = invert ? v < 0 : v > 0
  const label = `${v > 0 ? '+' : ''}${n(value, 1)}${unit}`
  return <span className={`story-delta ${v === 0 ? '' : good ? 'is-up' : 'is-down'}`}>{v > 0 ? '▲' : v < 0 ? '▼' : '•'} {label}</span>
}

function Chapter({ index, title, lead, children, aside }: { index: number; title: string; lead: string[]; children?: ReactNode; aside?: ReactNode }) {
  return (
    <section className="story-chapter" aria-labelledby={`story-ch-${index}`}>
      <div className="story-chapter__text">
        <span className="story-chapter__index">{String(index).padStart(2, '0')}</span>
        <h2 id={`story-ch-${index}`}>{title}</h2>
        {lead.map((sentence) => <p key={sentence}>{sentence}</p>)}
        {aside}
      </div>
      {children && <div className="story-chapter__chart">{children}</div>}
    </section>
  )
}

function weeksOption(weeks: Week[]) {
  const data = weeks.map((w) => ({
    value: Number(w.faturamento_bruto ?? 0),
    itemStyle: { color: w.partial ? C.blueLight : C.blue, borderRadius: [4, 4, 0, 0] },
  }))
  const best = Math.max(...weeks.filter((w) => !w.partial).map((w) => Number(w.faturamento_bruto ?? 0)), 0)
  return {
    grid: { left: 8, right: 8, top: 28, bottom: 8, containLabel: true },
    tooltip: {
      ...tooltipBase,
      formatter: (items: Array<{ dataIndex: number }>) => {
        const w = weeks[items[0].dataIndex]
        return `Semana de ${w.week_start.slice(8, 10)}/${w.week_start.slice(5, 7)}${w.partial ? ` (${w.days} de 7 dias)` : ''}<br/>${formatMoney(w.faturamento_bruto)} · ${n(w.pedidos)} pedidos`
      },
    },
    xAxis: { type: 'category', data: weeks.map((w) => `${w.week_start.slice(8, 10)}/${w.week_start.slice(5, 7)}`), axisTick: { show: false }, axisLine: { lineStyle: { color: C.axis } }, axisLabel: axisText },
    yAxis: { type: 'value', axisLabel: { ...axisText, formatter: (v: number) => (v >= 1000 ? `${Math.round(v / 1000)} mil` : String(v)) }, splitLine: { lineStyle: { color: C.grid } } },
    series: [{
      type: 'bar', data, barMaxWidth: 34,
      label: { show: true, position: 'top', color: C.ink2, fontSize: 10, formatter: ({ value, dataIndex }: { value: number; dataIndex: number }) => (value === best || weeks[dataIndex].partial ? (weeks[dataIndex].partial ? 'parcial' : `${Math.round(value / 1000)} mil`) : '') },
    }],
  }
}

function waterfallOption(rows: Array<{ label: string; value: number; kind: 'total' | 'up' | 'down' | 'unknown' }>, unit: 'money' | 'pct') {
  let running = 0
  const base: number[] = []
  const visible: Array<{ value: number; itemStyle: Record<string, unknown> }> = []
  for (const row of rows) {
    if (row.kind === 'total') {
      base.push(0)
      visible.push({ value: row.value, itemStyle: { color: C.blue, borderRadius: 3 } })
      running = row.value
    } else if (row.kind === 'unknown') {
      // Dado que não existe: barra curta pendurada no nível atual, cinza e tracejada, com "?" (não é zero).
      const stub = Math.max(running * 0.05, 1)
      base.push(Math.max(running - stub, 0))
      visible.push({ value: stub, itemStyle: { color: C.unknown, borderColor: C.ink2, borderType: 'dashed', borderWidth: 1 } })
    } else {
      const next = running + row.value
      base.push(Math.min(running, next))
      visible.push({ value: Math.abs(row.value), itemStyle: { color: row.value >= 0 ? C.aqua : C.red, borderRadius: 3 } })
      running = next
    }
  }
  const fmt = (v: number) => (unit === 'money' ? formatMoney(String(v.toFixed(2))) : `R$ ${n(v.toFixed(2), 2)}`)
  // Rótulo sobre a barra: na base de R$ 100 o "R$" sai (o eixo já diz), para caberem 10+ degraus sem sobrepor.
  const barText = (v: number) => (unit === 'money' ? fmt(v) : n(v.toFixed(2), 2))
  const many = rows.length > 7
  return {
    grid: { left: 8, right: 16, top: 24, bottom: 8, containLabel: true },
    tooltip: { ...tooltipBase, formatter: (items: Array<{ dataIndex: number }>) => { const r = rows[items[items.length - 1].dataIndex]; return `${r.label}<br/>${r.kind === 'unknown' ? 'sem dado' : fmt(r.value)}` } },
    xAxis: { type: 'category', data: rows.map((r) => r.label), axisTick: { show: false }, axisLine: { lineStyle: { color: C.axis } }, axisLabel: { ...axisText, interval: 0, width: many ? 56 : 70, overflow: 'break', lineHeight: 13 } },
    yAxis: { type: 'value', axisLabel: { ...axisText, formatter: (v: number) => v.toLocaleString('pt-BR') }, splitLine: { lineStyle: { color: C.grid } } },
    series: [
      { type: 'bar', stack: 'w', data: base, itemStyle: { color: 'transparent' }, emphasis: { disabled: true }, tooltip: { show: false } },
      {
        type: 'bar', stack: 'w', data: visible, barMaxWidth: 44,
        label: {
          show: true, position: 'top', fontSize: many ? 10 : 11, color: C.ink,
          formatter: ({ dataIndex }: { dataIndex: number }) => { const r = rows[dataIndex]; return r.kind === 'unknown' ? '?' : `${r.kind === 'down' || (r.kind !== 'total' && r.value < 0) ? '−' : r.kind === 'total' ? '' : '+'}${barText(Math.abs(r.value)).replace('-', '')}` },
        },
      },
    ],
  }
}

function moversOption(gains: Mover[], drops: Mover[]) {
  const rows = [...drops.slice(0, 5).reverse(), ...gains.slice(0, 5).reverse()]
  return {
    grid: { left: 8, right: 64, top: 8, bottom: 8, containLabel: true },
    tooltip: { ...tooltipBase, formatter: (items: Array<{ dataIndex: number }>) => { const r = rows[items[0].dataIndex]; return `${r.title ?? r.listing_id}<br/>${formatMoney(r.previous)} → ${formatMoney(r.current)}` } },
    xAxis: { type: 'value', axisLabel: { ...axisText, formatter: (v: number) => `${Math.round(v / 1000)} mil` }, splitLine: { lineStyle: { color: C.grid } } },
    yAxis: { type: 'category', data: rows.map((r) => short(r.title ?? r.listing_id, 30)), axisTick: { show: false }, axisLine: { lineStyle: { color: C.axis } }, axisLabel: { ...axisText, fontSize: 10 } },
    series: [{
      type: 'bar', barMaxWidth: 14,
      data: rows.map((r) => ({ value: Number(r.change_abs ?? 0), itemStyle: { color: Number(r.change_abs ?? 0) >= 0 ? C.blue : C.red, borderRadius: 3 } })),
      label: { show: true, position: 'right', fontSize: 10, color: C.ink, formatter: ({ value }: { value: number }) => `${value >= 0 ? '+' : '−'}${Math.abs(Math.round(value)).toLocaleString('pt-BR')}` },
    }],
  }
}

function paretoOption(points: Array<{ spend_pct: string; revenue_pct: string }>, marker: { spend_pct: string; revenue_pct: string } | null) {
  return {
    grid: { left: 8, right: 16, top: 24, bottom: 28, containLabel: true },
    tooltip: { trigger: 'item' as const, backgroundColor: '#20283a', borderWidth: 0, textStyle: { color: '#fff', fontSize: 12 }, formatter: ({ value }: { value: [number, number] }) => `${n(value[0], 0)}% do investimento<br/>${n(value[1], 0)}% da receita atribuída` },
    xAxis: { type: 'value', min: 0, max: 100, name: '% do investimento acumulado', nameLocation: 'middle', nameGap: 26, nameTextStyle: axisText, axisLabel: { ...axisText, formatter: '{value}%' }, splitLine: { lineStyle: { color: C.grid } } },
    yAxis: { type: 'value', min: 0, max: 100, axisLabel: { ...axisText, formatter: '{value}%' }, splitLine: { lineStyle: { color: C.grid } } },
    series: [
      { type: 'line', data: [[0, 0], [100, 100]], showSymbol: false, lineStyle: { color: C.axis, type: 'dashed', width: 1 }, tooltip: { show: false }, silent: true },
      {
        type: 'line', data: points.map((p) => [Number(p.spend_pct), Number(p.revenue_pct)]), showSymbol: false, smooth: false,
        lineStyle: { color: C.blue, width: 2 }, areaStyle: { color: 'rgba(37,125,224,0.08)' },
        markPoint: marker ? {
          symbol: 'circle', symbolSize: 10, itemStyle: { color: C.blue, borderColor: '#fff', borderWidth: 2 },
          data: [{ coord: [Number(marker.spend_pct), Number(marker.revenue_pct)] }],
          label: { show: true, position: 'right', color: C.ink, fontSize: 11, formatter: `${n(marker.revenue_pct, 0)}% da receita\ncom ${n(marker.spend_pct, 0)}% do investimento` },
        } : undefined,
      },
    ],
  }
}

function brandsOption(rows: Array<{ brand: string; revenue_share: string | null; spend_share: string | null }>) {
  const ordered = [...rows].reverse()
  const label = { show: true, position: 'right' as const, fontSize: 10, color: C.ink, formatter: ({ value }: { value: number }) => `${n(value, 0)}%` }
  return {
    grid: { left: 8, right: 36, top: 28, bottom: 8, containLabel: true },
    legend: { top: 0, left: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.ink2, fontSize: 11 } },
    tooltip: { ...tooltipBase, valueFormatter: (v: number) => `${n(v, 1)}%` },
    xAxis: { type: 'value', axisLabel: { ...axisText, formatter: '{value}%' }, splitLine: { lineStyle: { color: C.grid } } },
    yAxis: { type: 'category', data: ordered.map((r) => short(r.brand, 22)), axisTick: { show: false }, axisLine: { lineStyle: { color: C.axis } }, axisLabel: axisText },
    series: [
      { name: '% do faturamento', type: 'bar', data: ordered.map((r) => Number(r.revenue_share ?? 0)), itemStyle: { color: C.blue, borderRadius: 3 }, barMaxWidth: 10, barGap: '30%', label },
      { name: '% do investimento em Ads', type: 'bar', data: ordered.map((r) => Number(r.spend_share ?? 0)), itemStyle: { color: C.orange, borderRadius: 3 }, barMaxWidth: 10, label },
    ],
  }
}

/**
 * História do mês: a análise contada em capítulos. Cada frase vem de uma regra aplicada aos dados publicados
 * (nada é inventado por modelo); cada gráfico mostra o número que o texto afirma.
 */
export function StoryView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const [month, setMonth] = useState<string | null>(null)
  const query = useQuery({
    queryKey: ['month-story', month],
    queryFn: () => api<Story>(`/api/v1/management/story${month ? `?month=${month}` : ''}`),
  })
  const story = query.data

  const charts = useMemo(() => {
    if (!story || story.status !== 'ok') return null
    const d = story.chapters.why.decomposition
    const flow = story.chapters.flow.steps
    return {
      weeks: weeksOption(story.chapters.happened.weeks),
      why: d.available ? waterfallOption([
        { label: story.previous_label, value: Number(d.start), kind: 'total' },
        { label: 'Pedidos', value: Number(d.volume_effect), kind: Number(d.volume_effect) >= 0 ? 'up' : 'down' },
        { label: 'Ticket médio', value: Number(d.ticket_effect), kind: Number(d.ticket_effect) >= 0 ? 'up' : 'down' },
        { label: story.label.split(' ')[0], value: Number(d.end), kind: 'total' },
      ], 'money') : null,
      movers: story.chapters.why.gains.length + story.chapters.why.drops.length ? moversOption(story.chapters.why.gains, story.chapters.why.drops) : null,
      flow: flow.length ? waterfallOption(flow.map((s) => ({
        label: FLOW_LABELS[s.id] ?? s.label,
        value: Number(s.value ?? 0),
        kind: s.kind === 'total' ? 'total' : s.kind === 'unknown' ? 'unknown' : s.kind === 'in' ? 'up' : 'down',
      })), 'pct') : null,
      pareto: story.chapters.ads.pareto ? paretoOption(story.chapters.ads.pareto.points, story.chapters.ads.pareto.marker_90) : null,
      brands: story.chapters.brands.rows.length ? brandsOption(story.chapters.brands.rows) : null,
    }
  }, [story])

  if (query.isLoading) return <div className="content"><Skeleton lines={10} /></div>
  if (query.isError || !story) {
    return <div className="content"><Callout tone="negative" title="Não foi possível montar a história do mês">{(query.error as Error | null)?.message ?? 'Erro.'}</Callout></div>
  }
  if (story.status !== 'ok') {
    return <div className="content"><Callout tone="info" title="Ainda não há o que contar">{story.message ?? 'Importe as vendas do mês em Custos e dados › Importar planilhas.'}</Callout></div>
  }
  const k = story.kpis
  const ch = story.chapters
  const go = (view: string) => onNavigate?.(view)
  const needsSettings = ch.trust.assumptions.tax_rate == null || ch.trust.assumptions.min_margin == null

  return (
    <div className="content story">
      <header className="story-hero">
        <div className="story-hero__top">
          <span className="story-eyebrow"><BookOpen size={14} aria-hidden /> História de {story.label}</span>
          <label className="ab-month">
            Mês
            <input type="month" value={month ?? story.month} onChange={(event) => setMonth(event.target.value || null)} />
          </label>
        </div>
        <h1>{story.headline.title}</h1>
        <p>{story.headline.subtitle}</p>
        {story.sources && (
          <p className="story-asof" aria-label="Até quando vão os dados">
            Dados até: {story.sources.filter((source) => source.to).map((source) => `${source.label.toLowerCase()} ${formatDate(source.to)}`).join(' · ') || '—'}
            {story.imported_at && <> · última importação {formatDateTime(story.imported_at)}</>}
            {story.calculated_at && <> · calculado {formatDateTime(story.calculated_at)}</>}
          </p>
        )}
      </header>

      <section className="story-kpis" aria-label="Números do mês">
        <div><span>Faturamento</span><strong>{formatMoney(k.gross.value)}</strong><Delta value={k.gross.change_pct} /><small>{k.gross.basis === 'media_diaria' ? 'por dia, contra ' : 'contra '}{story.previous_label}</small></div>
        <div><span>Pedidos</span><strong>{n(k.orders.value)}</strong><Delta value={k.orders.change_pct} />{k.orders.basis === 'media_diaria' && <small>por dia</small>}</div>
        <div><span>Ticket médio</span><strong>{formatMoney(k.ticket.value)}</strong><Delta value={k.ticket.change_pct} /></div>
        <div><span>Chega na conta</span><strong>{formatPercent(k.repasse_pct.value, { decimals: 1 })}</strong><Delta value={k.repasse_pct.change_pp} unit=" p.p." /><small>do faturamento</small></div>
        <div><span>TACOS</span><strong>{formatPercent(k.tacos.value, { decimals: 2 })}</strong><small>máx. sugerido {formatPercent(k.tacos.max ?? null, { decimals: 2 })}</small></div>
        <div><span>ACOS</span><strong>{formatPercent(k.acos.value, { decimals: 2 })}</strong><small>máx. {formatPercent(k.acos.max ?? null, { decimals: 2 })} ({k.acos.source ?? '—'})</small></div>
      </section>

      <Chapter index={1} title="O que aconteceu" lead={ch.happened.text}>
        {charts?.weeks && <ReactECharts option={charts.weeks} style={{ height: 240 }} notMerge aria-label="Faturamento por semana" />}
        <p className="story-chart-note">Faturamento por semana (segunda a domingo). Barra clara = semana incompleta na base.</p>
      </Chapter>

      <Chapter index={2} title="Por que mudou" lead={ch.why.text}>
        {charts?.why && <>
          <ReactECharts option={charts.why} style={{ height: 220 }} notMerge aria-label="Variação do faturamento por pedidos e ticket" />
          <p className="story-chart-note">Faturamento {ch.why.decomposition.unit} separado em efeito pedidos e efeito ticket. As partes somam a variação.</p>
        </>}
        {ch.why.traffic?.available && (
          <div className="story-traffic" aria-label="Visitas e conversão">
            <div><span>Visitas únicas por dia</span><strong>{n(ch.why.traffic.current.visits_per_day)}</strong><Delta value={ch.why.traffic.visits_change_pct} /><small>antes {n(ch.why.traffic.previous.visits_per_day)}</small></div>
            <div><span>Conversão (vendas ÷ visitas)</span><strong>{formatPercent(ch.why.traffic.current.conversion_pct ?? null, { decimals: 2 })}</strong><Delta value={ch.why.traffic.conversion_change_pct} /><small>antes {formatPercent(ch.why.traffic.previous.conversion_pct ?? null, { decimals: 2 })}</small></div>
          </div>
        )}
        {charts?.movers && <>
          <ReactECharts option={charts.movers} style={{ height: 260 }} notMerge aria-label="Anúncios que mais subiram e caíram" />
          <p className="story-chart-note">Anúncios que mais subiram (azul) e caíram (vermelho), em R$ contra {story.previous_label}.</p>
        </>}
      </Chapter>

      <Chapter index={3} title="Para onde vai cada R$ 100 vendidos" lead={ch.flow.text}
        aside={needsSettings ? <button type="button" className="link-button" onClick={() => document.getElementById('story-settings')?.scrollIntoView({ behavior: 'smooth' })}>Informar imposto e margem</button> : undefined}>
        {charts?.flow && <ReactECharts option={charts.flow} style={{ height: 300 }} notMerge aria-label="Para onde vai cada 100 reais vendidos" />}
        <p className="story-chart-note">Base de R$ 100 de faturamento bruto. "?" = dado que ainda não existe no app (não é zero).</p>
      </Chapter>

      <Chapter index={4} title="Ads: onde o investimento rende e onde vaza" lead={ch.ads.text}
        aside={onNavigate ? <button type="button" className="link-button" onClick={() => go('ads-cpc')}>Ajustar campanhas em CPC e ROAS objetivo</button> : undefined}>
        {charts?.pareto && <ReactECharts option={charts.pareto} style={{ height: 280 }} notMerge aria-label="Concentração da receita atribuída pelo investimento" />}
        <p className="story-chart-note">Anúncios do menor para o maior ACOS; os sem venda ficam no fim. Quanto mais a curva sobe antes de andar para a direita, mais concentrado é o retorno. A diagonal é o investimento rendendo por igual.</p>
      </Chapter>

      {ch.brands.rows.length > 0 && (
        <Chapter index={5} title="Marcas: investimento × faturamento" lead={ch.brands.text}
          aside={onNavigate ? <button type="button" className="link-button" onClick={() => go('ads-brand')}>Ver verba por marca</button> : undefined}>
          {charts?.brands && <ReactECharts option={charts.brands} style={{ height: Math.max(220, ch.brands.rows.length * 34) }} notMerge aria-label="Participação de cada marca no faturamento e no investimento" />}
        </Chapter>
      )}

      <section className="story-actions" aria-labelledby="story-actions-title">
        <h2 id="story-actions-title">O que fazer agora</h2>
        <ol>
          {ch.actions.items.map((action) => (
            <li key={action.id}>
              <div>
                <strong>{action.title}</strong>
                <p>{action.detail}</p>
              </div>
              <div className="story-actions__side">
                {action.impact && <span className="story-actions__impact">{formatMoney(action.impact)}<small>{action.impact_label}</small></span>}
                {onNavigate && <button type="button" className="secondary-button" onClick={() => go(action.view)}>Abrir <ArrowRight size={13} /></button>}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="story-trust" aria-labelledby="story-trust-title">
        <h2 id="story-trust-title">Quanto confiar nestes números</h2>
        {ch.trust.items.length === 0 ? <p>Sem lacunas conhecidas neste mês.</p> : (
          <ul>
            {ch.trust.items.map((gap) => (
              <li key={gap.id}>
                <strong>{gap.title}</strong> — {gap.detail}{gap.blocks ? <> <em>Afeta: {gap.blocks}</em></> : null}
                {onNavigate && gap.view && gap.action && <> <button type="button" className="link-button" onClick={() => go(gap.view as string)}>{gap.action}</button></>}
              </li>
            ))}
          </ul>
        )}
        <div id="story-settings"><ProfitSettings /></div>
      </section>
    </div>
  )
}
