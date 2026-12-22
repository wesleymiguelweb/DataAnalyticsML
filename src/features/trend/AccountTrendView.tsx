import { useMemo, useState, type ReactNode } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Chart } from '../../design-system/Chart'
import { ArrowDownRight, ArrowUpRight, CircleAlert, Info, Table2, TrendingUp } from 'lucide-react'
import { accountTrendSchema } from '../../../frontend/contracts/analytics.schema'
import type { AccountTrendChange, AccountTrendComparison, AccountTrendMonth, AccountTrendPayload } from '../../../frontend/contracts/analytics'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
import { Callout, EmptyState, Skeleton, StatusPill, Term } from '../../design-system/primitives'
import { GridBackdrop } from '../../design-system/GridBackdrop'
import { Reveal } from '../../design-system/Reveal'
import { MEDIDAS } from '../../../frontend/contracts/glossary'
import { api } from '../../lib/api'
import { decimalSign, formatDate, formatDateTime, formatDecimal, formatMoney, formatPercent, type DecimalString } from '../../lib/format'

import { PALETTES, formatRichTooltip, type ThemeMode } from '../../lib/chartTheme'
import { useThemeMode } from '../../lib/theme'
type Props = { onNavigate: (view: string) => void }

function trendPalette(mode: ThemeMode) {
  const c = PALETTES[mode]
  const P = {
    blue: c.blue,
    blueLight: c.blueSoft,
    orange: c.amber,
    red: c.red,
    aqua: c.green,
    ink: c.n800,
    ink2: c.n500,
    grid: c.n100,
    muted: c.n300,
    partial: c.n150,
    violet: c.blue,
  }
  return {
    P,
    axisText: { color: P.ink2, fontSize: 12 },
    tooltipBase: { backgroundColor: c.tooltipBg, borderWidth: 0, textStyle: { color: c.tooltipInk, fontSize: 12 } },
  }
}
const CARD = 'rounded-xl border border-line bg-surface'

/** Eixo do gráfico: "R$ 250 mil". Só apresentação; os valores exibidos em texto vêm prontos da API. */
const axisMoney = (value: number) => (Math.abs(value) >= 1000 ? `R$ ${formatDecimal(String(Math.round(value / 1000)), 0)} mil` : `R$ ${formatDecimal(String(value), 0)}`)
const money = (value: DecimalString | null | undefined) => formatMoney(value ?? null, 'BRL')
const count = (value: DecimalString | null | undefined) => formatDecimal(value ?? null, 0) ?? '—'
const pct = (value: DecimalString | null | undefined, decimals = 2) => formatPercent(value ?? null, { decimals })

const BOUND_LEAD = { lower: 'pelo menos ', upper: 'no máximo ' } as const

function Delta({ change, points = false }: { change: AccountTrendChange | null | undefined; points?: boolean }) {
  if (!change) return <span className="text-xs text-faint">indisponível (mês incompleto)</span>
  const value = points ? change.diff : change.pct
  if (value == null) return <span className="text-xs text-faint">sem base de comparação</span>
  const sign = decimalSign(value)
  const lead = change.bound ? BOUND_LEAD[change.bound] : ''
  const Icon = sign === -1 ? ArrowDownRight : ArrowUpRight
  return (
    <span className={cx('inline-flex items-center gap-1 text-xs font-bold tabular-nums', sign === 1 ? 'text-positive' : sign === -1 ? 'text-negative' : 'text-muted')}>
      {sign !== 0 && <Icon size={14} aria-hidden />}
      {lead}{sign === 1 ? '+' : ''}{points ? `${formatDecimal(value, 2)} p.p.` : formatPercent(value, { decimals: 1 })}
    </span>
  )
}

function ChangeCard({ label, about, value, change, points, hint, partial, delay = 0 }: { label: string; about?: string; value: string; change: AccountTrendChange | null | undefined; points?: boolean; hint: string; partial?: boolean; delay?: number }) {
  return (
    <Reveal delay={delay} className="h-full">
      <article className={cx(CARD, 'flex h-full flex-col gap-1 px-4 py-3', partial && 'border-dashed')}>
        <span className="text-xs font-semibold tracking-wide text-muted uppercase"><Term name={label} description={about} /></span>
        <strong className="text-xl font-bold text-ink tabular-nums">{value}</strong>
        <Delta change={change} points={points} />
        <small className="text-xs leading-normal text-faint">{hint}</small>
      </article>
    </Reveal>
  )
}

function Panel({ title, lead, children, action }: { title: string; lead?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <Reveal>
      <section className={cx(CARD, 'flex flex-col gap-3 p-5')} aria-label={title}>
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex max-w-3xl flex-col gap-1">
            <h3 className="m-0 text-base font-bold text-ink">{title}</h3>
            {lead && <p className="m-0 text-sm leading-relaxed text-muted">{lead}</p>}
          </div>
          {action}
        </header>
        {children}
      </section>
    </Reveal>
  )
}

const TONE_STYLE = {
  neutral: { icon: Info, className: 'text-info' },
  positive: { icon: ArrowUpRight, className: 'text-positive' },
  negative: { icon: ArrowDownRight, className: 'text-negative' },
  warning: { icon: CircleAlert, className: 'text-warning' },
} as const

function MonthTable({ months }: { months: AccountTrendMonth[] }) {
  const [open, setOpen] = useState(false)
  const head = ['Mês', 'Situação', MEDIDAS.vendas_brutas.nome, MEDIDAS.vendas_ml.nome, MEDIDAS.unidades.nome, MEDIDAS.visitas.nome, MEDIDAS.conversao.nome, MEDIDAS.ticket_venda.nome, 'Preço/unid.', 'Unid./venda', 'Intenção ÷ compradores']
  return (
    <div className="flex flex-col gap-2">
      <Button size="sm" variant="ghost" className="self-start" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Table2 size={14} aria-hidden /> {open ? 'Ocultar tabela mês a mês' : 'Ver tabela mês a mês'}
      </Button>
      {open && (
        <div className="max-h-96 overflow-auto rounded-md border border-line-subtle">
          <table className="w-full border-collapse text-xs">
            <caption className="sr-only">Evolução da conta mês a mês</caption>
            <thead className="sticky top-0 bg-surface-subtle">
              <tr>{head.map((column, index) => <th key={column} scope="col" className={cx('px-3 py-2 font-semibold whitespace-nowrap text-muted', index > 1 ? 'text-right' : 'text-left')}>{column}</th>)}</tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month} className="border-t border-line-subtle">
                  <th scope="row" className="px-3 py-1.5 text-left font-semibold text-ink">{m.label}</th>
                  <td className="px-3 py-1.5 text-left">
                    {m.status === 'complete' ? 'Completo' : 'Incompleto'}
                    {m.source === 'negocio' && <span className="text-faint"> · evolução do negócio</span>}
                    {m.source === 'dia' && <span className="text-faint"> · por dia</span>}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(m.gross)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{count(m.sales_count)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{count(m.units)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{count(m.visits_unique)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {m.conversion_pct == null ? 'mês incompleto' : (
                      <>
                        {pct(m.conversion_pct)}
                        {m.conversion_ci_low_pct != null && m.conversion_ci_high_pct != null && (
                          <span className="text-faint"> ({pct(m.conversion_ci_low_pct)}–{pct(m.conversion_ci_high_pct)})</span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(m.ticket)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(m.price_per_unit)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatDecimal(m.units_per_sale, 2) ?? '—'}</td>
                  <td className={cx('px-3 py-1.5 text-right tabular-nums', m.intent_status !== 'ok' && 'text-faint')}>
                    {formatDecimal(m.intent_per_buyer, 2) ?? '—'}{m.intent_status === 'below_buyers' ? ' (impossível)' : m.intent_status === 'series_break' ? ' (quebra)' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 text-xs leading-normal text-faint">
            Ao lado da conversão, entre parênteses, o intervalo de confiança de 95% (Wilson) sobre as visitas
            únicas do mês: mês com pouco volume tem faixa mais larga. Mês incompleto não tem conversão nem intervalo.
          </p>
        </div>
      )}
    </div>
  )
}

/**
 * Evolução da conta mês a mês, pelo relatório "Métricas do desempenho dos seus produtos" do Mercado Livre.
 * Responde: a conta cresce ou encolhe, e por qual conta — visitas, conversão, unidades por venda ou preço?
 * Clique num mês para compará-lo; a decomposição vem pronta do servidor e soma exatamente a variação.
 */
export function AccountTrendView({ onNavigate }: Props) {
  const [target, setTarget] = useState<string | null>(null)
  const [base, setBase] = useState<string | null>(null)

  const query = useQuery({
    queryKey: ['account-trend', base, target],
    queryFn: () => {
      const params = new URLSearchParams()
      if (base) params.set('base', base)
      if (target) params.set('target', target)
      const suffix = params.toString() ? `?${params}` : ''
      return api<unknown>(`/api/v1/analytics/account-trend${suffix}`).then((payload) => accountTrendSchema.parse(payload) as AccountTrendPayload)
    },
    placeholderData: keepPreviousData,
  })
  const data = query.data
  const months = useMemo(() => data?.months ?? [], [data])
  const cmp = data?.comparison ?? null
  const selectedTarget = cmp?.target ?? null
  const selectedBase = cmp?.base ?? null

  const selectTarget = (month: string) => {
    setTarget(month)
    setBase(null) // padrão: o mês anterior a ele
  }

  const themeMode = useThemeMode()
  const mainChart = useMemo(() => {
    if (!months.length) return null
    const { P, axisText, tooltipBase } = trendPalette(themeMode)
    return {
      tooltip: {
        ...tooltipBase, trigger: 'axis' as const, axisPointer: { type: 'shadow' as const },
        formatter: (items: Array<{ dataIndex: number }>) => {
          const m = months[items[0].dataIndex]
          if (!m) return ''
          return formatRichTooltip({
            title: m.label,
            subtitle: m.status === 'partial' ? 'Mês parcial' : 'Mês completo',
            rows: [
              { label: MEDIDAS.vendas_brutas.nome, value: money(m.gross), dotColor: P.blue, tone: 'info' },
              { label: 'Vendas / Visitas únicas', value: `${count(m.sales_count)} / ${count(m.visits_unique)}` },
              { label: 'Conversão', value: m.conversion_pct == null ? 'Indisponível (incompleto)' : pct(m.conversion_pct), dotColor: P.orange, tone: 'warning' },
              { label: 'Ticket / Preço unid.', value: `${money(m.ticket)} · ${money(m.price_per_unit)}` },
            ],
            footer: 'Clique para comparar este mês na decomposição',
          })
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: axisText },
      grid: { left: 8, right: 12, top: 28, bottom: 40, containLabel: true },
      xAxis: { type: 'category', data: months.map((m) => (m.status === 'partial' ? `${m.label}*` : m.label)), axisLabel: { ...axisText, interval: 0 }, axisTick: { show: false } },
      yAxis: [
        { type: 'value', axisLabel: { ...axisText, formatter: axisMoney }, splitLine: { lineStyle: { color: P.grid } } },
        { type: 'value', axisLabel: { ...axisText, formatter: (v: number) => `${formatDecimal(String(v), 1)}%` }, splitLine: { show: false } },
      ],
      series: [
        {
          name: MEDIDAS.vendas_brutas.nome, type: 'bar', barMaxWidth: 44, cursor: 'pointer',
          data: months.map((m) => ({
            value: m.gross == null ? null : Number(m.gross),
            itemStyle: {
              color: m.month === selectedTarget ? P.blue : m.month === selectedBase ? P.blueLight : m.status === 'partial' ? P.partial : P.muted,
              borderRadius: [4, 4, 0, 0],
              borderType: m.status === 'partial' ? 'dashed' : 'solid',
              borderColor: m.status === 'partial' ? P.ink2 : 'transparent',
              borderWidth: m.status === 'partial' ? 1 : 0,
            },
          })),
        },
        {
          name: 'Conversão (vendas ÷ visitas únicas)', type: 'line', yAxisIndex: 1, symbolSize: 7, connectNulls: false,
          data: months.map((m) => (m.conversion_pct == null ? null : Number(m.conversion_pct))),
          itemStyle: { color: P.orange }, lineStyle: { width: 2 },
          label: { show: true, position: 'top', fontSize: 12, color: P.ink, formatter: (p: { value: number | null }) => (p.value == null ? '' : `${formatDecimal(String(p.value), 2)}%`) },
        },
      ],
    }
  }, [months, selectedTarget, selectedBase, themeMode])

  const steps = cmp?.decomposition.steps
  const waterfall = useMemo(() => {
    if (!steps?.length) return null
    const { P, axisText, tooltipBase } = trendPalette(themeMode)
    const lows = steps.map((s) => Math.min(Number(s.start), Number(s.end)))
    const heights = steps.map((s) => Math.abs(Number(s.end) - Number(s.start)))
    const colorOf = (kind: string) => (kind === 'total' ? P.ink : kind === 'up' ? P.aqua : P.red)
    return {
      animationDuration: 300,
      tooltip: {
        ...tooltipBase, trigger: 'axis' as const, axisPointer: { type: 'shadow' as const },
        formatter: (items: Array<{ dataIndex: number }>) => {
          const s = steps[items[0].dataIndex]
          return s.kind === 'total' ? `${s.label}: ${money(s.value)}` : `${s.label}: ${decimalSign(s.value) === 1 ? '+' : ''}${money(s.value)}`
        },
      },
      grid: { left: 8, right: 12, top: 28, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: steps.map((s) => s.label), axisLabel: { ...axisText, interval: 0, width: 92, overflow: 'break' }, axisTick: { show: false } },
      yAxis: { type: 'value', axisLabel: { ...axisText, formatter: axisMoney }, splitLine: { lineStyle: { color: P.grid } } },
      series: [
        { type: 'bar', stack: 'w', silent: true, itemStyle: { color: 'transparent' }, data: lows },
        {
          type: 'bar', stack: 'w', barMaxWidth: 56,
          data: steps.map((s, i) => ({ value: heights[i], itemStyle: { color: colorOf(s.kind), borderRadius: 3 } })),
          label: {
            show: true, position: 'top', fontSize: 12, color: P.ink,
            formatter: (p: { dataIndex: number }) => {
              const s = steps[p.dataIndex]
              if (s.kind === 'total') return axisMoney(Number(s.value))
              return `${decimalSign(s.value) === 1 ? '+' : '−'}${axisMoney(Math.abs(Number(s.value)))}`
            },
          },
        },
      ],
    }
  }, [steps, themeMode])

  const indexChart = useMemo(() => {
    const rows = months.filter((m) => m.index)
    if (rows.length < 2) return null
    const { P, axisText, tooltipBase } = trendPalette(themeMode)
    const line = (name: string, key: 'visits' | 'conversion' | 'ticket' | 'price_per_unit', color: string, dashed = false) => ({
      name, type: 'line', symbolSize: 6, data: rows.map((m) => (m.index?.[key] == null ? null : Number(m.index[key]))),
      itemStyle: { color }, lineStyle: { width: 2, type: dashed ? 'dashed' : 'solid' },
      endLabel: { show: true, fontSize: 12, color, formatter: (p: { value: number }) => formatDecimal(String(p.value), 0) ?? '' },
    })
    return {
      animationDuration: 300,
      tooltip: { ...tooltipBase, trigger: 'axis' as const },
      legend: { bottom: 0, itemWidth: 12, itemHeight: 8, textStyle: axisText },
      grid: { left: 8, right: 36, top: 16, bottom: 40, containLabel: true },
      xAxis: { type: 'category', data: rows.map((m) => m.label), axisLabel: axisText, axisTick: { show: false } },
      yAxis: { type: 'value', scale: true, axisLabel: axisText, splitLine: { lineStyle: { color: P.grid } } },
      series: [
        line(MEDIDAS.visitas.nome, 'visits', P.blue),
        line(MEDIDAS.conversao.nome, 'conversion', P.orange),
        line(MEDIDAS.ticket_venda.nome, 'ticket', P.violet, true),
        line('Preço por unidade', 'price_per_unit', P.aqua, true),
        { type: 'line', silent: true, data: [], markLine: { silent: true, symbol: 'none', lineStyle: { color: P.ink2, type: 'dotted' }, label: { show: false }, data: [{ yAxis: 100 }] } },
      ],
    }
  }, [months, themeMode])

  const heading = (
    <div className="relative overflow-hidden rounded-xl border border-line bg-surface px-5 py-5">
      <GridBackdrop />
      <header className="relative z-10 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">Visão geral</span>
          <h2 className="m-0 mt-1 text-xl font-bold text-ink">Evolução da conta</h2>
          <p className="m-0 mt-1 text-sm text-muted">Vendas brutas, visitas e conversão mês a mês, e o que explica cada variação: mais ou menos gente, conversão, unidades por venda ou preço.</p>
        </div>
      </header>
    </div>
  )

  if (query.isLoading) return <div className="flex flex-col gap-4 font-sans">{heading}<Skeleton lines={6} /></div>
  if (query.isError) {
    return <div className="flex flex-col gap-4 font-sans">{heading}<Callout tone="negative" title="Não foi possível montar a evolução da conta">{(query.error as Error).message}</Callout></div>
  }
  if (!data || data.status === 'unavailable' || !months.length) {
    return (
      <div className="flex flex-col gap-4 font-sans">
        {heading}
        <EmptyState
          title="Falta o relatório de desempenho da conta"
          description={data?.reason ?? 'Exporte em Métricas › Desempenho dos produtos › Exportar, por mês, do início do ano até hoje.'}
          action={<Button variant="primary" onClick={() => onNavigate('import')}>Importar relatório</Button>}
        />
      </div>
    )
  }

  const targetMonth = months.find((m) => m.month === selectedTarget)
  const changes = cmp?.changes
  const partialMonths = months.filter((m) => m.status === 'partial')
  const adsMonths = months.filter((m) => m.ads)
  const intentBreak = data.intent?.break_from ? months.find((m) => m.month === data.intent?.break_from) : null
  const peak = data.from_peak

  return (
    <div className="flex flex-col gap-4 font-sans">
      {heading}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <StatusPill tone="info">Agregado do Mercado Livre</StatusPill>
        <span>{data.source?.label} · {months[0].label} a {months[months.length - 1].label} · {data.coverage?.complete} de {data.coverage?.months} meses completos · dados até {formatDate(data.data_as_of, '—')} · calculado em {formatDateTime(data.calculated_at)}</span>
      </div>
      <p className="m-0 text-xs leading-normal text-faint">{data.source?.note}</p>

      {data.insights && data.insights.length > 0 && (
        <Panel title="O que os números dizem" lead="Leitura automática da série, com as regras escritas abaixo. Diz onde está a variação, não a causa.">
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {data.insights.map((item) => {
              const tone = TONE_STYLE[item.tone]
              const Icon = tone.icon
              return (
                <li key={item.id} className="flex items-start gap-2.5 text-sm leading-relaxed text-text">
                  <Icon size={16} className={cx('mt-0.5 shrink-0', tone.className)} aria-hidden />
                  <span>{item.text}</span>
                </li>
              )
            })}
          </ul>
        </Panel>
      )}

      <Panel
        title="Mês a mês"
        lead="Barras: vendas brutas. Linha: conversão. Clique num mês para compará-lo com o anterior; meses com * estão incompletos."
        action={
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-1.5 text-muted">
              Comparar
              <select aria-label="Mês comparado" className="h-8 rounded-md border border-line bg-surface px-2 font-sans text-sm text-ink"
                value={selectedTarget ?? ''} onChange={(event) => selectTarget(event.target.value)}>
                {months.map((m) => <option key={m.month} value={m.month}>{m.label}{m.status === 'partial' ? ' (incompleto)' : ''}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-muted">
              com
              <select aria-label="Mês de base" className="h-8 rounded-md border border-line bg-surface px-2 font-sans text-sm text-ink"
                value={selectedBase ?? ''} onChange={(event) => { setTarget(selectedTarget); setBase(event.target.value) }}>
                {months.filter((m) => m.month !== selectedTarget).map((m) => <option key={m.month} value={m.month}>{m.label}{m.status === 'partial' ? ' (incompleto)' : ''}</option>)}
              </select>
            </label>
            {peak && (
              <Button size="sm" variant="secondary" onClick={() => { setTarget(peak.target); setBase(peak.base) }}>
                <TrendingUp size={14} aria-hidden /> Do pico ({peak.base_label}) ao último completo
              </Button>
            )}
          </div>
        }
      >
        {mainChart && (
          <Chart label="Vendas brutas por mês (barras) e conversão (linha)" option={mainChart} style={{ height: 320 }} notMerge
            onEvents={{ click: (event: { dataIndex?: number }) => { if (event.dataIndex != null) selectTarget(months[event.dataIndex].month) } }} />
        )}
        <MonthTable months={months} />
      </Panel>

      {cmp && changes && (
        <section aria-label={`${cmp.target_label} contra ${cmp.base_label}`} className="flex flex-col gap-3">
          <h3 className="m-0 text-base font-bold text-ink">{cmp.target_label} contra {cmp.base_label}{query.isFetching ? ' · atualizando…' : ''}</h3>
          {cmp.reasons.length > 0 && (
            <Callout tone="warning" title={cmp.bound === 'lower' ? 'Mês mais novo incompleto: a variação real é maior que a mostrada' : cmp.bound === 'upper' ? 'Mês de base incompleto: a variação real é menor que a mostrada' : 'Comparação indisponível'}>
              {cmp.reasons.join(' ')}
            </Callout>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            <ChangeCard delay={0} label={MEDIDAS.vendas_brutas.nome} about={MEDIDAS.vendas_brutas.descricao} value={money(changes.gross.target)} change={changes.gross} hint={`${cmp.base_label}: ${money(changes.gross.base)}`} partial={targetMonth?.status === 'partial'} />
            <ChangeCard delay={60} label={MEDIDAS.vendas_ml.nome} about={MEDIDAS.vendas_ml.descricao} value={count(changes.sales_count.target)} change={changes.sales_count} hint="cada produto de um pacote conta uma venda" />
            <ChangeCard delay={120} label={MEDIDAS.visitas.nome} about={MEDIDAS.visitas.descricao} value={count(changes.visits_unique.target)} change={changes.visits_unique} hint={`${cmp.base_label}: ${count(changes.visits_unique.base)}`} />
            <ChangeCard delay={180} label={MEDIDAS.conversao.nome} about={MEDIDAS.conversao.descricao} value={changes.conversion_pct ? pct(changes.conversion_pct.target) : 'Indisponível'} change={changes.conversion_pct} points hint="quantidade de vendas ÷ visitas" />
            <ChangeCard delay={240} label={MEDIDAS.ticket_venda.nome} about={MEDIDAS.ticket_venda.descricao} value={changes.ticket ? money(changes.ticket.target) : money(targetMonth?.ticket)} change={changes.ticket} hint="vendas brutas ÷ quantidade de vendas" />
            <ChangeCard delay={300} label="Preço por unidade" value={changes.price_per_unit ? money(changes.price_per_unit.target) : money(targetMonth?.price_per_unit)} change={changes.price_per_unit} hint="preço e mix de produtos juntos" />
          </div>
          <Decomposition cmp={cmp} chart={waterfall} rule={data.rules.decomposition} />
        </section>
      )}

      {indexChart && (
        <Panel title="Qual fator andou" lead={`Base 100 = ${months.find((m) => m.index)?.label}. Acima de 100 o fator cresceu desde então; abaixo, caiu. Meses incompletos ficam fora.`}>
          <Chart label="Fatores da conta em índice base 100, mês a mês" option={indexChart} style={{ height: 280 }} notMerge />
        </Panel>
      )}

      <Panel title="Ads contra as vendas brutas da conta"
        lead={`${data.rules.tacos_gross} ${data.rules.ads_share}`}
        action={<Button size="sm" variant="ghost" onClick={() => onNavigate('import')}>Importar Ads de outros meses</Button>}>
        {adsMonths.length === 0 ? (
          <p className="m-0 text-sm text-muted">Nenhum relatório de Ads importado cobre um destes meses. Exporte o Product Ads de cada mês fechado (do dia 1º ao último dia).</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {adsMonths.map((m) => {
              const ads = m.ads!
              const lead = ads.bound ? BOUND_LEAD[ads.bound] : ''
              return (
                <article key={m.month} className={cx('flex flex-col gap-1.5 rounded-lg border border-line-subtle p-4', ads.status !== 'complete' && 'border-dashed')}>
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-sm text-ink">{m.label}</strong>
                    <StatusPill tone={ads.status === 'complete' ? (ads.bound ? 'warning' : 'positive') : 'warning'}>
                      {ads.status === 'complete' ? (ads.bound ? 'vendas do mês incompletas' : 'mês inteiro') : ads.status === 'incomplete' ? `Ads de ${ads.days_covered} dias` : 'cruza a virada do mês'}
                    </StatusPill>
                  </div>
                  <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                    <dt className="text-muted"><Term name={MEDIDAS.gasto_ads.nome} description={MEDIDAS.gasto_ads.descricao} /></dt><dd className="m-0 text-right font-semibold text-ink tabular-nums">{money(ads.spend)}</dd>
                    <dt className="text-muted"><Term name={MEDIDAS.acos.nome} description={MEDIDAS.acos.descricao} /></dt><dd className="m-0 text-right tabular-nums">{pct(ads.acos)}</dd>
                    <dt className="text-muted"><Term name={MEDIDAS.tacos_bruto.nome} description={MEDIDAS.tacos_bruto.descricao} /></dt><dd className="m-0 text-right font-semibold text-ink tabular-nums">{ads.tacos_gross ? `${lead}${pct(ads.tacos_gross)}` : 'indisponível'}</dd>
                    <dt className="text-muted"><Term name={MEDIDAS.peso_ads.nome} description={MEDIDAS.peso_ads.descricao} /></dt><dd className="m-0 text-right tabular-nums">{ads.ads_share_pct ? `${lead}${pct(ads.ads_share_pct, 1)}` : 'indisponível'}</dd>
                  </dl>
                  {ads.note && <p className="m-0 text-xs leading-normal text-faint">{ads.note}</p>}
                </article>
              )
            })}
          </div>
        )}
        <p className="m-0 text-xs text-faint">Ads importados para {adsMonths.length} de {months.length} meses.</p>
      </Panel>

      {(partialMonths.length > 0 || intentBreak) && (
        <Panel title="Qualidade dos dados">
          <div className="flex flex-col gap-3">
            {partialMonths.map((m) => (
              <Callout key={m.month} tone="warning" title={`${m.label} está incompleto`}>
                {m.partial_reason}{' '}
                <Button size="sm" variant="ghost" onClick={() => onNavigate('import')}>Importar exportação atualizada</Button>
              </Callout>
            ))}
            {intentBreak && (
              <Callout tone="info" title={`Intenção de compra não é comparável a partir de ${intentBreak.label}`}>
                {data.rules.intent} Meses com menos visitantes com intenção do que compradores: {data.intent?.below_buyers.map((month) => months.find((m) => m.month === month)?.label).join(', ') || 'nenhum'}.
                A conversão em vendas (vendas ÷ visitas únicas) não usa essa medida e continua comparável.
              </Callout>
            )}
          </div>
        </Panel>
      )}

      <p className="m-0 text-xs leading-normal text-faint">{data.rules.partial}</p>
    </div>
  )
}

type ChartOption = Record<string, unknown>

function Decomposition({ cmp, chart, rule }: { cmp: AccountTrendComparison; chart: ChartOption | null; rule: string }) {
  const dec = cmp.decomposition
  if (dec.status !== 'ok' || !dec.factors || !chart) {
    return (
      <Panel title="Por que mudou">
        <p className="m-0 text-sm text-muted">{dec.reason ?? 'Decomposição indisponível para estes meses.'} Escolha dois meses completos para ver de onde veio a variação.</p>
      </Panel>
    )
  }
  const factors = [...dec.factors].sort((a, b) => Math.abs(Number(b.effect)) - Math.abs(Number(a.effect)))
  return (
    <Panel title={`Por que mudou: de ${money(dec.base_gross)} para ${money(dec.target_gross)}`} lead={rule}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Chart label="Cascata da variação do faturamento entre os dois meses, por fator" option={chart} style={{ height: 300 }} notMerge />
        <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Efeitos, do maior para o menor">
          {factors.map((factor) => {
            const sign = decimalSign(factor.effect)
            return (
              <li key={factor.id} className="flex items-baseline justify-between gap-3 border-b border-line-subtle pb-2 text-sm">
                <span className="text-text">
                  {factor.label}
                  <span className="ml-1.5 text-xs text-faint">{factor.change_pct == null ? '' : `${decimalSign(factor.change_pct) === 1 ? '+' : ''}${formatPercent(factor.change_pct, { decimals: 1 })}`}</span>
                </span>
                <strong className={cx('tabular-nums', sign === 1 ? 'text-positive' : sign === -1 ? 'text-negative' : 'text-muted')}>
                  {sign === 1 ? '+' : ''}{money(factor.effect)}
                </strong>
              </li>
            )
          })}
          <li className="flex items-baseline justify-between gap-3 text-sm font-semibold">
            <span className="text-ink">Variação total</span>
            <span className="text-ink tabular-nums">{decimalSign(dec.change) === 1 ? '+' : ''}{money(dec.change)}</span>
          </li>
          {dec.rounding && decimalSign(dec.rounding) !== 0 && (
            <li className="text-xs text-faint">Arredondamento dos efeitos em centavos: {money(dec.rounding)}.</li>
          )}
        </ol>
      </div>
    </Panel>
  )
}
