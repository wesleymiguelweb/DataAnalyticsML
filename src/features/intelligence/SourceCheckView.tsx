import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDownRight, ArrowUpRight, CheckCircle2, CircleAlert, Info } from 'lucide-react'
import { cx } from '../../design-system/cx'
import { Button } from '../../design-system/Button'
import { Callout, EmptyState, Skeleton, StatusPill } from '../../design-system/primitives'
import {
  sourceReconciliationSchema,
  type SourceReconciliationResponse,
} from '../../../frontend/contracts/analytics.schema'
import { api } from '../../lib/api'
import { formatDateTime, formatDecimal, formatMoney, formatPercent, type DecimalString } from '../../lib/format'

type Props = { onNavigate: (view: string) => void }

const CARD = 'rounded-xl border border-line bg-surface'
const money = (value: DecimalString | null | undefined) => formatMoney(value ?? null, 'BRL')
const pct = (value: DecimalString | null | undefined, decimals = 1) => formatPercent(value ?? null, { decimals })

const VERDICT: Record<string, { label: string; tone: 'positive' | 'warning' | 'negative' | 'neutral' }> = {
  igual: { label: 'igual', tone: 'positive' },
  pequena: { label: 'diferença pequena', tone: 'positive' },
  relevante: { label: 'diferença relevante', tone: 'warning' },
  grande: { label: 'diferença grande', tone: 'negative' },
  divergente: { label: 'divergente', tone: 'negative' },
  uma_fonte: { label: 'só uma fonte', tone: 'neutral' },
  fonte_unica: { label: 'só uma fonte', tone: 'neutral' },
}

function Panel({ title, lead, children }: { title: string; lead?: string; children: React.ReactNode }) {
  return (
    <section className={cx(CARD, 'flex flex-col gap-3 p-5')} aria-label={title}>
      <header className="flex max-w-3xl flex-col gap-1">
        <h3 className="m-0 text-base font-bold text-ink">{title}</h3>
        {lead && <p className="m-0 text-sm leading-relaxed text-muted">{lead}</p>}
      </header>
      {children}
    </section>
  )
}

/**
 * Conferência de fontes: onde os relatórios do Mercado Livre divergem entre si, com a causa de cada diferença.
 *
 * Existe porque o mesmo número tem mais de uma origem: comparar a tela com o painel do Mercado Livre sem saber
 * qual exportação está por trás faz qualquer diferença parecer erro de cálculo. Aqui a diferença é medida, não
 * corrigida: nenhuma fonte é escolhida em silêncio e nenhuma é somada com a outra.
 */
export function SourceCheckView({ onNavigate }: Props) {
  const [field, setField] = useState<string>('spend')
  const query = useQuery({
    queryKey: ['source-reconciliation'],
    queryFn: () => api<unknown>('/api/v1/analytics/source-reconciliation')
      .then((payload) => sourceReconciliationSchema.parse(payload) as SourceReconciliationResponse),
  })
  const data = query.data

  const adsRows = useMemo(
    () => (data?.ads.rows ?? []).filter((row) => row.field === field),
    [data, field],
  )
  const heading = (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">
        <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">Dados</span>
        <h2 className="m-0 mt-1 text-xl font-bold text-ink">Conferência de fontes</h2>
        <p className="m-0 mt-1 text-sm text-muted">O mesmo número aparece em mais de um relatório do Mercado Livre, e eles não concordam entre si. Aqui está cada diferença, com a causa — para conferir o painel do Mercado Livre nos mesmos termos.</p>
      </div>
    </header>
  )

  if (query.isLoading) return <div className="flex flex-col gap-4 font-sans">{heading}<Skeleton lines={7} /></div>
  if (query.isError) {
    return (
      <div className="flex flex-col gap-4 font-sans">
        {heading}
        <Callout tone="negative" alert title="Não foi possível montar a conferência">{(query.error as Error).message}</Callout>
      </div>
    )
  }
  if (!data || data.status === 'unavailable') {
    return (
      <div className="flex flex-col gap-4 font-sans">
        {heading}
        <EmptyState
          title="Nada para conferir ainda"
          description={data?.reason ?? 'Importe os relatórios do Mercado Livre em Dados › Importar planilhas.'}
          action={<Button variant="primary" onClick={() => onNavigate('import')}>Importar planilhas</Button>}
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 font-sans">
      {heading}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <StatusPill tone="info">Fonte contra fonte</StatusPill>
        <span>calculado em {formatDateTime(data.calculated_at)}</span>
      </div>

      {data.verdicts.length > 0 && (
        <Panel title="O que a conferência encontrou">
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {data.verdicts.map((verdict) => {
              const tone = verdict.tone === 'positive' ? 'positive' : verdict.tone === 'negative' ? 'negative' : verdict.tone === 'warning' ? 'warning' : 'neutral'
              const Icon = verdict.tone === 'positive' ? CheckCircle2 : verdict.tone === 'warning' ? CircleAlert : verdict.tone === 'negative' ? ArrowDownRight : Info
              return (
                <li key={verdict.id} className="flex items-start gap-2.5 text-sm leading-relaxed text-text">
                  <Icon size={16} className={cx('mt-0.5 shrink-0', tone === 'positive' ? 'text-positive' : tone === 'negative' ? 'text-negative' : tone === 'warning' ? 'text-warning' : 'text-info')} aria-hidden />
                  <span>{verdict.text}</span>
                </li>
              )
            })}
          </ul>
        </Panel>
      )}

      {data.revenue.status === 'ok' ? (
        <Panel
          title="Faturamento do mês: dois relatórios"
          lead="O desempenho dos produtos traz centavos; a evolução do negócio arredonda ao real. Diferença dentro da tolerância é arredondamento da origem, não erro de cálculo."
        >
          <div className="overflow-auto rounded-md border border-line-subtle">
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">Vendas brutas por mês em cada relatório</caption>
              <thead className="bg-surface-subtle">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-semibold text-muted">Mês</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Desempenho dos produtos</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Evolução do negócio</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Diferença</th>
                  <th scope="col" className="px-3 py-2 text-left font-semibold text-muted">Veredicto</th>
                </tr>
              </thead>
              <tbody>
                {data.revenue.rows.map((row) => {
                  const verdict = VERDICT[row.verdict]
                  return (
                    <tr key={row.month} className="border-t border-line-subtle">
                      <th scope="row" className="px-3 py-1.5 text-left font-semibold text-ink">{row.label}</th>
                      <td className="px-3 py-1.5 text-right tabular-nums">
                        {row.desempenho ? money(row.desempenho.gross) : <span className="text-faint">não cobre</span>}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">
                        {row.negocio ? money(row.negocio.gross) : <span className="text-faint">não cobre</span>}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{row.diff == null ? '—' : money(row.diff)}</td>
                      <td className="px-3 py-1.5 text-left"><StatusPill tone={verdict.tone}>{verdict.label}</StatusPill></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs leading-normal text-faint">
            {data.revenue.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        </Panel>
      ) : (
        <Panel title="Faturamento do mês">
          <Callout tone="info" title="Sem as duas fontes">{data.revenue.reason}</Callout>
        </Panel>
      )}

      {data.ads.status === 'ok' ? (
        <Panel
          title="Publicidade: quatro exportações do mesmo período"
          lead="Cada relatório mede por um recorte diferente. O gasto quase coincide; as vendas atribuídas divergem por definição. Somar duas fontes conta a mesma venda duas vezes."
        >
          <div className="flex flex-wrap gap-2" role="group" aria-label="Métrica comparada">
            {data.ads.fields.map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={field === item.id ? 'primary' : 'ghost'}
                aria-pressed={field === item.id}
                onClick={() => setField(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </div>
          <div className="overflow-auto rounded-md border border-line-subtle">
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">A mesma métrica de publicidade em cada exportação, mês a mês</caption>
              <thead className="bg-surface-subtle">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-semibold text-muted">Mês</th>
                  {data.ads.sources.map((source) => (
                    <th key={source.id} scope="col" className="px-3 py-2 text-right font-semibold text-muted" title={source.definition}>{source.label}</th>
                  ))}
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Desencontro</th>
                  <th scope="col" className="px-3 py-2 text-left font-semibold text-muted">Veredicto</th>
                </tr>
              </thead>
              <tbody>
                {adsRows.map((row) => {
                  const verdict = VERDICT[row.verdict]
                  return (
                    <tr key={`${row.field}-${row.month}`} className="border-t border-line-subtle">
                      <th scope="row" className="px-3 py-1.5 text-left font-semibold text-ink">
                        {row.label}{row.partial && <span className="ml-1 font-normal text-faint">(parcial)</span>}
                      </th>
                      {data.ads.sources.map((source) => {
                        const value = row.values[source.id]
                        return (
                          <td key={source.id} className="px-3 py-1.5 text-right tabular-nums">
                            {value == null
                              ? <span className="text-faint">—</span>
                              : row.unit === 'money' ? money(value) : (formatDecimal(value, 0) ?? '—')}
                          </td>
                        )
                      })}
                      <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{row.spread_pct == null ? '—' : pct(row.spread_pct)}</td>
                      <td className="px-3 py-1.5 text-left"><StatusPill tone={verdict.tone}>{verdict.label}</StatusPill></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <h4 className="m-0 mt-1 text-sm font-bold text-ink">O que cada exportação mede, e onde o sistema a usa</h4>
          <dl className="m-0 grid gap-x-6 gap-y-3 [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
            {data.ads.sources.map((source) => (
              <div key={source.id} className="flex flex-col gap-0.5">
                <dt className="text-sm font-bold text-ink">{source.label} <span className="font-normal text-faint">({source.grain})</span></dt>
                <dd className="m-0 text-sm leading-relaxed text-text">
                  {source.definition}
                  <span className="mt-1 block text-xs text-faint">Telas: {source.used_in.join(' · ')}</span>
                </dd>
              </div>
            ))}
          </dl>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs leading-normal text-faint">
            {data.ads.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        </Panel>
      ) : (
        <Panel title="Publicidade">
          <Callout tone="info" title="Sem relatório de Ads">{data.ads.reason}</Callout>
        </Panel>
      )}

      {data.internal.status === 'ok' && (
        <Panel
          title="A evolução do negócio contra si mesma"
          lead={data.internal.note}
        >
          <div className="overflow-auto rounded-md border border-line-subtle">
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">Total de vendas brutas em cada bloco do mesmo relatório</caption>
              <thead className="bg-surface-subtle">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-semibold text-muted">Bloco</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Partes</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Vendas brutas</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Contra a soma dos meses</th>
                </tr>
              </thead>
              <tbody>
                {data.internal.rows.map((row) => (
                  <tr key={row.block} className="border-t border-line-subtle">
                    <th scope="row" className="px-3 py-1.5 text-left font-semibold text-ink">{row.label}</th>
                    <td className="px-3 py-1.5 text-right tabular-nums">{row.parts}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(row.gross)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {row.diff == null ? <span className="text-faint">referência</span> : (
                        <span className="inline-flex items-center gap-1">
                          {Number(row.diff) >= 0 ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}
                          {money(row.diff)} ({pct(row.diff_pct, 2)})
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {data.rules && (
        <Panel title="Regras desta conferência">
          <dl className="m-0 grid gap-x-6 gap-y-2 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
            {Object.entries(data.rules).map(([key, text]) => (
              <div key={key} className="flex flex-col gap-0.5">
                <dt className="text-xs font-bold tracking-wide text-muted uppercase">{key}</dt>
                <dd className="m-0 text-sm leading-relaxed text-text">{text}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      )}
    </div>
  )
}
