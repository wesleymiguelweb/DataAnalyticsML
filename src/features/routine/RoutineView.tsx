import { useState, type ReactNode } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ArrowDownRight, ArrowUpRight, CalendarCheck, ClipboardList, Download } from 'lucide-react'
import { routineSchema } from '../../../frontend/contracts/analytics.schema'
import type { RoutineCadence, RoutineLane, RoutinePayload, RoutineReading } from '../../../frontend/contracts/analytics'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
import { Callout, SegmentedControl, Skeleton, StatusPill, Term, type Tone } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { bandLabel, weekday } from './bandLabel'
import { decimalSign, formatDate, formatDateTime, formatDecimal, formatMoney, formatMultiple, formatPercent, type DecimalString } from '../../lib/format'

type Props = { onNavigate: (view: string) => void }
type Align = 'weeks' | 'days'

const CARD = 'rounded-xl border border-line bg-surface'

const CADENCES: Array<{ value: RoutineCadence; label: string }> = [
  { value: 'day', label: 'Diário' },
  { value: 'week', label: 'Semanal' },
  { value: '30', label: '30 dias' },
  { value: '60', label: '60 dias' },
  { value: '90', label: '90 dias' },
]
const ALIGNS: Array<{ value: Align; label: string }> = [
  { value: 'weeks', label: 'Semanas fechadas' },
  { value: 'days', label: 'Dias corridos' },
]

const LANE_STATUS: Record<RoutineLane['status'], { label: string; tone: Tone }> = {
  complete: { label: 'Completa', tone: 'positive' },
  partial: { label: 'Parcial', tone: 'warning' },
  stale: { label: 'Desatualizada', tone: 'warning' },
  none: { label: 'Falta', tone: 'negative' },
  not_applicable: { label: 'Não se aplica', tone: 'neutral' },
}

/** Grupos de leitura, na ordem em que a pergunta da rotina é respondida: loja, Ads, os dois juntos, pedidos. */
/** Como cada fonte detalha o número, em palavras do vendedor (o backend manda o grão técnico). */
const GRAIN_TEXT: Record<string, string> = {
  dia: 'um número por dia',
  semana: 'um número por semana',
  mês: 'um número por mês',
  período: 'um número para o período do arquivo',
  retrato: 'retrato de um dia',
}

const GROUPS: Array<{ lane: string; title: string; lead: string }> = [
  { lane: 'trafego', title: 'Loja', lead: 'Desempenho dos produtos por dia: vendas brutas, visitas e conversão.' },
  { lane: 'ads_semana', title: 'Ads', lead: 'Semanas completas de segunda a domingo; campanhas encerradas entram pelo relatório por espaço.' },
  { lane: 'cruzado', title: 'Ads contra vendas brutas', lead: 'Só quando Ads e vendas brutas cobrem a mesma janela inteira.' },
  { lane: 'vendas', title: 'Planilha de vendas', lead: 'Só quando a planilha cobre a janela e confere com o total do Mercado Livre.' },
]


function shift(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const span = (from: string, to: string) => (from === to ? formatDate(from) : `${formatDate(from)} a ${formatDate(to)}`)

function formatValue(value: DecimalString | null, unit: RoutineReading['unit']): string {
  if (unit === 'money') return formatMoney(value, 'BRL')
  if (unit === 'percent') return formatPercent(value, { decimals: 2 })
  if (unit === 'multiple') return formatMultiple(value)
  // contagem: média da faixa pode ter centavos (26,25 vendas por dia)
  if (value == null) return '—'
  return formatDecimal(value, value.includes('.') && !/\.0+$/.test(value) ? 2 : 0) ?? '—'
}

function Change({ reading }: { reading: RoutineReading }) {
  const change = reading.change
  if (!change) return null
  const sign = decimalSign(change.value)
  const good = reading.better == null || sign === 0 ? null : (sign === 1) === (reading.better === 'up')
  const Icon = sign === -1 ? ArrowDownRight : ArrowUpRight
  const text = change.kind === 'pp'
    ? `${sign === 1 ? '+' : ''}${formatDecimal(change.value, 2)} p.p.`
    : formatPercent(change.value, { decimals: 1, signed: true })
  return (
    <span className={cx('inline-flex items-center gap-1 text-xs font-bold tabular-nums', good === true ? 'text-positive' : good === false ? 'text-negative' : 'text-muted')}>
      {sign !== 0 && <Icon size={14} aria-hidden />}
      {text}
    </span>
  )
}

function ReadingCard({ reading, day }: { reading: RoutineReading; day: string | null }) {
  const unavailable = reading.value == null
  return (
    <article className={cx(CARD, 'flex flex-col gap-1 px-4 py-3', unavailable && 'border-dashed bg-surface-subtle')} aria-label={reading.label}>
      <span className="text-xs font-semibold tracking-wide text-muted uppercase"><Term name={reading.label} description={reading.description} /></span>
      <strong className={cx('text-xl font-bold tabular-nums', unavailable ? 'text-faint' : 'text-ink')}>
        {unavailable ? 'indisponível' : formatValue(reading.value, reading.unit)}
      </strong>
      {reading.status === 'outside_band' && <span className="self-start"><StatusPill tone="warning">Fora da faixa</StatusPill></span>}
      {!unavailable && <Change reading={reading} />}
      {reading.band ? (
        <small className="text-xs leading-normal text-faint">
          Faixa {day ? bandLabel(day, reading.band.n) : `dos ${reading.band.n} dias de comparação`}: {formatValue(reading.band.min, reading.unit)} a {formatValue(reading.band.max, reading.unit)} (média {formatValue(reading.band.mean, reading.unit)})
        </small>
      ) : reading.baseline != null ? (
        <small className="text-xs leading-normal text-faint">Janela anterior: {formatValue(reading.baseline, reading.unit)}</small>
      ) : null}
      {reading.reason && <small className="text-xs leading-normal text-faint">{reading.reason}</small>}
    </article>
  )
}

function Panel({ title, lead, children, action, icon }: { title: string; lead?: ReactNode; children: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <section className={cx(CARD, 'flex flex-col gap-3 p-5')} aria-label={title}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex max-w-3xl flex-col gap-1">
          <h3 className="m-0 flex items-center gap-2 text-base font-bold text-ink">{icon}{title}</h3>
          {lead && <p className="m-0 text-sm leading-relaxed text-muted">{lead}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

function Coverage({ lane, which }: { lane: RoutineLane; which: 'target' | 'baseline' }) {
  const cov = which === 'target' ? lane.target : lane.baseline
  if (!cov) return <span className="text-faint">—</span>
  if (cov.status === 'not_applicable') return <span className="text-faint">não se aplica</span>
  return (
    <span className="flex flex-col gap-0.5">
      <span className="tabular-nums">{cov.days_covered} de {cov.days} {cov.days === 1 ? 'dia' : 'dias'}</span>
      {cov.missing.length > 0 && cov.days_covered > 0 && (
        <span className="text-faint">faltam {cov.missing.map((m) => span(m.from, m.to)).join('; ')}</span>
      )}
    </span>
  )
}

/**
 * Lista em grade, não `<table>`: o CSS legado global de `table/th/td` (App.css, fora de camada) vence os utilitários e
 * tela nova não cria CSS próprio (ADR 0014). Cada fonte é um item com rótulos explícitos, legível também no celular.
 */
function Lanes({ lanes }: { lanes: RoutineLane[] }) {
  const field = 'flex flex-col gap-0.5 text-xs'
  const label = 'text-xs font-semibold text-faint'
  return (
    <ul className="m-0 flex list-none flex-col p-0" aria-label="Cobertura de cada fonte na janela">
      {lanes.map((lane) => {
        const status = LANE_STATUS[lane.status]
        return (
          <li key={lane.id} aria-label={lane.label} className="grid gap-x-4 gap-y-2 border-t border-line-subtle py-3 first:border-t-0 md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)]">
            <div className={field}>
              <span className="text-sm font-semibold text-ink"><Term name={lane.label} description={lane.description} /></span>
              <span className="text-muted">{GRAIN_TEXT[lane.grain] ?? lane.grain}</span>
            </div>
            <div className={field}><span className={label}>Situação</span><span><StatusPill tone={status.tone}>{status.label}</StatusPill></span></div>
            <div className={field}><span className={label}>Janela</span><span className="text-text"><Coverage lane={lane} which="target" /></span></div>
            <div className={field}><span className={label}>Comparação</span><span className="text-text"><Coverage lane={lane} which="baseline" /></span></div>
            <div className={field}><span className={label}>Último dado</span><span className="text-text tabular-nums">{formatDate(lane.last_date, '—')}</span></div>
            {lane.note && <p className="m-0 text-xs leading-normal text-muted md:col-span-5">{lane.note}</p>}
          </li>
        )
      })}
    </ul>
  )
}

function Checklist({ data, onNavigate }: { data: RoutinePayload; onNavigate: (view: string) => void }) {
  if (!data.checklist.length) {
    return (
      <Callout tone="positive" title="Nada a exportar para esta janela">
        As fontes que respondem por esta janela estão publicadas. O que aparece como “não se aplica” vem por semana ou por mês.
      </Callout>
    )
  }
  return (
    <Panel
      title="O que exportar para completar esta janela"
      lead="Com as datas exatas. Cada arquivo publicado refaz as leituras desta tela; a versão mais nova do mesmo dia vale."
      icon={<Download size={16} aria-hidden />}
      action={<Button size="sm" variant="primary" onClick={() => onNavigate('import')}>Importar planilhas</Button>}
    >
      <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Exportações pendentes">
        {data.checklist.map((item) => {
          const status = LANE_STATUS[item.status as RoutineLane['status']] ?? LANE_STATUS.none
          return (
            <li key={item.lane} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line-subtle pb-2 text-sm">
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold text-ink">{item.label}</span>
                <span className="text-xs text-muted">{item.menu}</span>
              </span>
              <span className="flex items-center gap-2">
                <span className="tabular-nums text-text">{span(item.from, item.to)}</span>
                <StatusPill tone={status.tone}>{status.label}</StatusPill>
              </span>
            </li>
          )
        })}
      </ol>
    </Panel>
  )
}

function Prices({ prices }: { prices: NonNullable<RoutinePayload['prices']> }) {
  // a planilha tem uma linha por anúncio × variação: as contagens de preço são de linhas, não de anúncios
  const items = [
    { label: 'Anúncios no retrato', value: String(prices.listings), hint: `${prices.rows} linhas (anúncio × variação)` },
    { label: 'Linhas com preço em outros canais', value: String(prices.with_channel_price), hint: `de ${prices.rows}` },
    { label: 'Linhas mais caras aqui que nos outros canais', value: String(prices.above_channel), hint: `de ${prices.with_channel_price}` },
    { label: 'Diferença mediana', value: formatPercent(prices.median_gap_pct, { decimals: 1 }), hint: 'preço pago aqui sobre o dos outros canais' },
  ]
  return (
    <Panel
      title={`Preços: retrato de ${formatDate(prices.captured_on)}`}
      lead={`${prices.age_days === 0 ? 'No último dia da janela' : `${prices.age_days} ${prices.age_days === 1 ? 'dia' : 'dias'} antes do fim da janela`}. “Preço competitivo” é o que o Mercado Livre encontrou nos outros canais onde você vende, não o preço de concorrentes. Abaixo dele, o anúncio mantém os benefícios de exposição.`}
    >
      <dl className="m-0 grid grid-cols-2 gap-3 md:grid-cols-4">
        {items.map((item) => (
          <div key={item.label} className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted">{item.label}</dt>
            <dd className="m-0 flex flex-col">
              <span className="text-lg font-bold text-ink tabular-nums">{item.value}</span>
              <span className="text-xs text-faint">{item.hint}</span>
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  )
}

const PLAN_LABEL: Record<string, string> = { day: 'Diário', week: 'Semanal', month: 'Mensal' }

function Plan({ plan }: { plan: RoutinePayload['plan'] }) {
  return (
    <Panel title="Rotina recomendada" lead="O que exportar em cada cadência, para que cada janela tenha a fonte que responde por ela." icon={<ClipboardList size={16} aria-hidden />}>
      <div className="grid gap-3 lg:grid-cols-3">
        {plan.map((step) => (
          <article key={step.cadence} className="flex flex-col gap-2 rounded-lg border border-line-subtle p-4" aria-label={`Rotina ${PLAN_LABEL[step.cadence] ?? step.cadence}`}>
            <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">{PLAN_LABEL[step.cadence] ?? step.cadence} · {step.when}</span>
            <p className="m-0 text-sm font-semibold text-ink">{step.question}</p>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {step.exports.map((item) => (
                <li key={`${item.lane}-${item.report}`} className="text-xs leading-normal">
                  <span className="block font-semibold text-text"><Term name={item.report} description={item.description} /></span>
                  <span className="block text-muted">{item.menu}</span>
                  <span className="block text-faint">{item.period}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </Panel>
  )
}

/**
 * Rotina por janela: o que mudou contra a janela anterior comparável, com quais fontes, e o que exportar.
 * Toda conta vem pronta do servidor; a tela só escolhe a janela e apresenta.
 */
export function RoutineView({ onNavigate }: Props) {
  const [cadence, setCadence] = useState<RoutineCadence>('week')
  const [align, setAlign] = useState<Align>('weeks')
  const [anchor, setAnchor] = useState<string | null>(null)
  const long = cadence === '30' || cadence === '60' || cadence === '90'

  const query = useQuery({
    queryKey: ['routine', cadence, long ? align : null, anchor],
    queryFn: () => {
      const params = new URLSearchParams({ cadence })
      if (long) params.set('align', align)
      if (anchor) params.set('anchor', anchor)
      return api<unknown>(`/api/v1/management/routine?${params}`).then((payload) => routineSchema.parse(payload) as RoutinePayload)
    },
    placeholderData: keepPreviousData,
  })
  const data = query.data

  const heading = (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">
        <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">Visão geral</span>
        <h2 className="m-0 mt-1 text-xl font-bold text-ink">Rotina de análise</h2>
        <p className="m-0 mt-1 text-sm text-muted">Diário, semanal, 30, 60 e 90 dias: o que mudou contra a janela anterior comparável, com quais dados, e o que exportar para responder o resto.</p>
      </div>
    </header>
  )

  const controls = (
    <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
      <div className="flex flex-col gap-1">
        <span className="text-xs font-semibold text-muted">Janela</span>
        <SegmentedControl ariaLabel="Janela" options={CADENCES} value={cadence} onChange={setCadence} />
      </div>
      {long && (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-muted">Recorte</span>
          <SegmentedControl ariaLabel="Recorte" options={ALIGNS} value={align} onChange={setAlign} />
        </div>
      )}
      <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
        Último dia da análise
        <input
          type="date"
          className="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink"
          value={anchor ?? data?.anchor ?? ''}
          max={data ? shift(data.today, -1) : undefined}
          onChange={(event) => setAnchor(event.target.value || null)}
        />
      </label>
      {anchor && <Button size="sm" variant="ghost" onClick={() => setAnchor(null)}>Voltar para ontem</Button>}
      {data?.latest_complete_day && data.latest_complete_day !== data.anchor && (
        <Button size="sm" variant="secondary" onClick={() => setAnchor(data.latest_complete_day)}>
          Último dia com dados ({formatDate(data.latest_complete_day)})
        </Button>
      )}
    </div>
  )

  if (query.isLoading) return <div className="flex flex-col gap-4 font-sans">{heading}{controls}<Skeleton lines={6} /></div>
  if (query.isError || !data) {
    return (
      <div className="flex flex-col gap-4 font-sans">
        {heading}{controls}
        <Callout tone="negative" title="Não foi possível montar a rotina">{(query.error as Error | null)?.message ?? 'Resposta vazia do servidor.'}</Callout>
      </div>
    )
  }

  const band = data.cadence === 'day'
  const weekdayLabel = band ? weekday(data.window.from) : null
  const baselineText = band
    ? `${weekdayLabel ? `Mesmo dia da semana (${weekdayLabel})` : 'Mesmo dia da semana'}: ${data.baseline.map((b) => formatDate(b.from)).join(', ')}`
    : data.baseline.map((b) => `${span(b.from, b.to)} (${b.days} ${b.days === 1 ? 'dia' : 'dias'})`).join('; ')

  return (
    <div className={cx('flex flex-col gap-4 font-sans', query.isFetching && 'opacity-80')}>
      {heading}
      {controls}

      <section className={cx(CARD, 'flex flex-col gap-2 p-5')} aria-label="Janela analisada">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <span className="flex items-center gap-2 text-base font-bold text-ink">
            <CalendarCheck size={16} aria-hidden />
            {data.cadence_label}: {span(data.window.from, data.window.to)} ({data.window.days} {data.window.days === 1 ? 'dia' : 'dias'})
          </span>
          <span className="text-sm text-muted">Comparada com: {baselineText}</span>
        </div>
        <p className="m-0 text-sm leading-relaxed text-muted">{data.window_note}</p>
        <p className="m-0 text-xs text-faint">
          Dados até {formatDate(data.data_as_of, '—')} · último dia completo do relatório por dia: {formatDate(data.latest_complete_day, 'nenhum')} · calculado em {formatDateTime(data.calculated_at)} · valores em {data.currency}
        </p>
      </section>

      {data.status === 'unavailable' && (
        <Callout tone="warning" title="Nenhuma leitura disponível para esta janela">
          Nenhuma fonte publicada cobre a janela inteira. A lista abaixo diz o que exportar e com quais datas.
        </Callout>
      )}

      <Checklist data={data} onNavigate={onNavigate} />

      {GROUPS.map((group) => {
        const readings = data.readings.filter((r) => r.lane === group.lane)
        if (!readings.length) return null
        const allMissing = readings.every((r) => r.value == null)
        return (
          <Panel key={group.lane} title={group.title} lead={group.lead}>
            {allMissing ? (
              <p className="m-0 text-sm text-muted">{readings[0].reason ?? 'Sem dado para esta janela.'}</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {readings.map((reading) => <ReadingCard key={reading.id} reading={reading} day={band ? data.window.from : null} />)}
              </div>
            )}
          </Panel>
        )
      })}

      {data.prices && <Prices prices={data.prices} />}

      <Panel title="Cobertura de cada fonte" lead="Leitura só existe com a fonte cobrindo todos os dias da janela; comparação, só com a janela anterior também coberta.">
        <Lanes lanes={data.lanes} />
      </Panel>

      <Plan plan={data.plan} />

      <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-xs leading-normal text-faint" aria-label="Regras desta tela">
        {data.rules.map((rule) => <li key={rule}>{rule}</li>)}
      </ul>
    </div>
  )
}
