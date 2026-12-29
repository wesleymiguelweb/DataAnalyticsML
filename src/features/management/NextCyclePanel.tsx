import { useQuery } from '@tanstack/react-query'
import { cx } from '../../design-system/cx'
import { Callout, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { formatDate, formatMultiple, formatPercent } from '../../lib/format'

type Value = string | null
type Outlook = 'provavel' | 'incerto' | 'improvavel'
export type AdsForecast = { status: 'unavailable' | 'insufficient_history'; reason: string } | {
  status: 'ok'; next: { from: string; to: string }; current: { from: string; to: string }; method: { label: string }; warning: Value
  backtest: { tests: number; typical_error_pct: string; low_ratio: string; high_ratio: string }
  campaigns: Array<{
    campaign: string; status: 'ok' | 'poucos_pedidos'; orders: number; current: Value; goal: Value; expected: Value; low: Value; high: Value; goal_chance_pct: number | null; profit_chance_pct: number | null; outlook: Outlook | null
    bar: { low: number | null; high: number | null; expected: number | null; goal: number | null }
  }>
}
const OUTLOOK: Record<Outlook, { label: string; tone: Tone }> = { provavel: { label: 'Provável', tone: 'positive' }, incerto: { label: 'Incerto', tone: 'warning' }, improvavel: { label: 'Improvável', tone: 'negative' } }
const GRID = 'grid gap-x-6 gap-y-2 md:grid-cols-[170px_minmax(0,1fr)_270px] md:items-center'

/** ROAS provável de cada campanha nos próximos 14 dias. A largura da faixa é o erro medido no passado da conta. */
export function NextCyclePanel({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const query = useQuery({ queryKey: ['ads-forecast'], queryFn: () => api<AdsForecast>('/api/v1/management/ads-forecast') })
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-5" aria-labelledby="next-cycle">
      <QueryBoundary query={query} lines={5}>
        {(data) => {
          const title = <h3 id="next-cycle" className="m-0 text-base font-bold text-ink">ROAS provável no próximo ciclo</h3>
          if (data.status !== 'ok') return <>{title}<p className="m-0 text-sm text-muted">{data.reason}</p></>
          const ready = data.campaigns.filter((c) => c.status === 'ok')
          const few = data.campaigns.filter((c) => c.status !== 'ok')
          return (
            <>
              <div className="flex max-w-3xl flex-col gap-1">{title}
                <p className="m-0 text-sm text-muted">De {formatDate(data.next.from)} a {formatDate(data.next.to)}, sem mudar nada. A faixa cobre 8 em cada 10 resultados do passado; a marca vertical é o objetivo.</p>
              </div>
              {data.warning && <Callout tone="warning" title="Data comercial no meio">{data.warning}</Callout>}
              {ready.length === 0 ? <p className="m-0 text-sm text-muted">Nenhuma campanha tem pedidos suficientes para prever.</p> : (
                <ul className="m-0 list-none p-0">
                  {ready.map((c) => (
                    <li key={c.campaign} className={cx(GRID, 'border-b border-line py-3 last:border-0')}>
                      <span><strong className="block text-sm text-ink">{c.campaign}</strong><small className="text-xs text-muted tabular-nums">último ciclo {formatMultiple(c.current)}</small></span>
                      <span className="flex flex-col gap-1.5">
                        <span className="relative block h-3 rounded-full bg-canvas" role="img" aria-label={`Entre ${formatMultiple(c.low)} e ${formatMultiple(c.high)}, mais provável ${formatMultiple(c.expected)}${c.goal === null ? '' : `; objetivo ${formatMultiple(c.goal)}`}`}>
                          <span className="absolute inset-y-0 rounded-full bg-info/25" style={{ left: `${c.bar.low}%`, width: `${c.bar.high! - c.bar.low!}%` }} />
                          <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-info" style={{ left: `${c.bar.expected}%` }} />
                          {c.bar.goal !== null && <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `min(${c.bar.goal}%, calc(100% - 2px))` }} />}
                        </span>
                        <small className="text-xs text-muted tabular-nums">{formatMultiple(c.low)} a {formatMultiple(c.high)}, centro {formatMultiple(c.expected)}</small>
                      </span>
                      <span className="text-sm text-ink">
                        {c.outlook ? <><StatusPill tone={OUTLOOK[c.outlook].tone}>{OUTLOOK[c.outlook].label}</StatusPill> <span className="tabular-nums">{c.goal_chance_pct}% de chance de chegar a {formatMultiple(c.goal)}</span></> : 'Sem objetivo no relatório'}
                        <small className="block text-xs text-muted">{c.profit_chance_pct === null ? 'chance de dar lucro: falta custo ou imposto' : `${c.profit_chance_pct}% de chance de não dar prejuízo`}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {few.length > 0 && <p className="m-0 text-sm text-muted">Com menos de 10 pedidos no ciclo não dá para prever: {few.map((c) => c.campaign).join(', ')}.</p>}
              <SourceNote>Relatório de Campanhas, base de {formatDate(data.current.from)} a {formatDate(data.current.to)}.</SourceNote>
              <p className="m-0 max-w-3xl text-xs leading-normal text-muted">
                Método: {data.method.label}, o que menos errou em {data.backtest.tests} testes com ciclos já encerrados. Metade errou até {formatPercent(data.backtest.typical_error_pct, { decimals: 0 })}; em 8 de cada 10 o real ficou entre {formatPercent(String(Number(data.backtest.low_ratio) * 100), { decimals: 0 })} e {formatPercent(String(Number(data.backtest.high_ratio) * 100), { decimals: 0 })} do previsto. Objetivo improvável não pede mais verba: o que mudar está no{' '}
                {onNavigate ? <button type="button" className="link-button" onClick={() => onNavigate('ads-diagnosis')}>Plano de ajustes</button> : 'Plano de ajustes'}.
              </p>
            </>
          )
        }}
      </QueryBoundary>
    </section>
  )
}
