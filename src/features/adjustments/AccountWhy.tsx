import { useMemo } from 'react'
import { Chart } from '../../design-system/Chart'
import { StatusPill, type Tone } from '../../design-system/primitives'
import { PALETTES } from '../../lib/chartTheme'
import { formatDate, formatDecimal, formatMultiple, formatPercent } from '../../lib/format'
import { useThemeMode } from '../../lib/theme'
import type { AccountWhyData, AdsEvent } from './adjustmentModel'

const KIND: Record<AdsEvent['kind'], { label: string; tone: Tone }> = {
  ajuste: { label: 'Ajuste seu', tone: 'info' }, data: { label: 'Calendário', tone: 'warning' }, campanha: { label: 'Campanha', tone: 'neutral' },
  preco: { label: 'Preço', tone: 'neutral' }, titulo: { label: 'Título', tone: 'neutral' }, anuncios: { label: 'Anúncios', tone: 'neutral' },
}
const points = (v: string) => `${Number(v) > 0 ? '+' : ''}${formatDecimal(v, 2)}`
const when = (e: AdsEvent) => (e.to ? `${formatDate(e.from)} a ${formatDate(e.to)}` : e.precision === 'dia' ? formatDate(e.from) : `a partir de ${formatDate(e.from)}`)

function Events({ events }: { events: AdsEvent[] }) {
  if (events.length === 0) return <p className="m-0 text-sm text-muted">Nenhuma mudança encontrada nos dois ciclos. Mudança de meta ou orçamento só aparece se você registrar.</p>
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold text-ink">O que mudou junto ({events.length})</summary>
      <p className="mt-1 mb-2 text-sm text-muted">Aconteceu nos mesmos dias. Ajuda a formar hipótese; não prova que causou a variação.</p>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {events.map((e) => (
          <li key={e.id} className="grid gap-x-4 gap-y-1 text-sm text-ink md:grid-cols-[170px_minmax(0,1fr)]">
            <span className="text-muted tabular-nums">{when(e)}</span>
            <div className="flex flex-col gap-1">
              <span><StatusPill tone={KIND[e.kind].tone}>{KIND[e.kind].label}</StatusPill> <strong>{e.campaign ? `${e.campaign}: ${e.label.toLowerCase()}` : e.label}.</strong> <span className="text-muted">{e.text}</span></span>
              {e.items.length > 0 && <ul className="m-0 flex flex-col gap-0.5 pl-5 text-muted">{e.items.map((i) => <li key={i}>{i}</li>)}{e.more > 0 && <li>e mais {e.more}</li>}</ul>}
            </div>
          </li>
        ))}
      </ol>
    </details>
  )
}

/** Variação do ROAS da conta entre os ciclos, separada em contas que somam. */
export function AccountWhy({ why, events }: { why: AccountWhyData; events: AdsEvent[] }) {
  const c = PALETTES[useThemeMode()]
  const steps = why.status === 'ok' ? why.steps : null
  const option = useMemo(() => {
    if (!steps) return null
    return {
      grid: { left: 8, right: 12, top: 24, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (items: Array<{ dataIndex: number }>) => { const s = steps[items[0].dataIndex]; return `${s.label}: ${s.kind === 'total' ? formatMultiple(s.value) : points(s.value)}` } },
      xAxis: { type: 'category', data: steps.map((s) => s.label), axisTick: { show: false }, axisLabel: { color: c.n500, interval: 0, width: 68, overflow: 'break', fontSize: 11 } },
      yAxis: { type: 'value', axisLabel: { color: c.n500 }, splitLine: { lineStyle: { color: c.n150 } } },
      series: [
        { type: 'bar', stack: 'roas', silent: true, itemStyle: { color: 'transparent' }, data: steps.map((s) => Math.min(Number(s.start), Number(s.end))) },
        {
          type: 'bar', stack: 'roas', barMaxWidth: 56,
          data: steps.map((s) => ({ value: Math.abs(Number(s.end) - Number(s.start)), itemStyle: { color: s.kind === 'total' ? c.n500 : s.kind === 'up' ? c.green : c.red, borderRadius: 3 } })),
          label: { show: true, position: 'top', color: c.n800, formatter: (p: { dataIndex: number }) => { const s = steps[p.dataIndex]; return s.kind === 'total' ? formatMultiple(s.value) : points(s.value) } },
        },
      ],
    }
  }, [steps, c])
  return (
    <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4" aria-labelledby="account-why">
      <div>
        <h3 id="account-why" className="m-0 text-base font-bold text-ink">Por que o ROAS da conta mudou</h3>
        <p className="m-0 max-w-4xl text-sm text-muted">{why.status === 'ok' ? `${why.text} Conta inteira, com campanhas já encerradas; por isso difere do quadro acima, que só tem as campanhas com objetivo.` : why.reason}</p>
      </div>
      {why.status === 'ok' && option && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <Chart label="Cascata do ROAS da conta entre os dois ciclos: conversão, valor por pedido, custo por clique e distribuição do gasto" option={option} style={{ height: 260 }} />
          <div>
            <strong className="text-sm text-ink">Campanhas que mais moveram</strong>
            <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
              {why.campaigns.map((i) => (
                <li key={i.campaign} className="flex items-baseline justify-between gap-3 border-b border-line pb-2 text-sm last:border-0">
                  <span className="text-ink"><strong>{i.campaign}</strong> {i.reason}<small className="block text-xs text-muted">ROAS {i.roas_previous === null ? 'sem gasto' : formatMultiple(i.roas_previous)} → {i.roas_current === null ? 'sem gasto' : formatMultiple(i.roas_current)} · {formatPercent(i.share_previous_pct, { decimals: 0 })} → {formatPercent(i.share_current_pct, { decimals: 0 })} do gasto</small></span>
                  <strong className="whitespace-nowrap text-ink tabular-nums">{points(i.points)}</strong>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <Events events={events} />
    </section>
  )
}
